// cascade-demo network: where the private route tables live, and how the demo
// reads and writes them.
//
// Two actuators behind one interface:
//   ec2  real VPC resources on LocalStack (a VPC, three NAT gateways, three private
//        route tables). A person fixes the incident with `aws ec2 replace-route`,
//        and this module reads the result with DescribeRouteTables.
//   s3   for a sandbox without the EC2 service: the same routes as one JSON object
//        in the config bucket. A person fixes it by uploading a corrected object.
//
// The EC2 calls use the plain EC2 Query API over fetch instead of the SDK client,
// so the simulation library gains no dependency. LocalStack routes a request by
// the service named in the Authorization header's credential scope and does not
// check the signature. The paced client refuses real AWS endpoints before any of
// this runs, and a real endpoint would reject the placeholder signature anyway.

import type { DemoAws, DemoAwsConfig } from '../web-edge-demo/aws';
import { DEFAULT_ZONE_IDS, NETWORK, ZONES, ZONE_COUNT, configBucketOf } from './refs';
import type { Infra } from './model';

// ── A small XML reader (EC2 answers in XML) ──────────────────────────────────

export interface XmlNode {
  name: string;
  text: string;
  children: XmlNode[];
}

const ENTITIES: Record<string, string> = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&apos;': "'" };
const decode = (s: string): string => s.replace(/&(amp|lt|gt|quot|apos);/g, (m) => ENTITIES[m] ?? m);

/** Parse an XML document into a tree of elements. Attributes and comments are ignored. */
export function parseXml(xml: string): XmlNode {
  const root: XmlNode = { name: '#document', text: '', children: [] };
  const stack: XmlNode[] = [root];
  const re = /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<(\/?)([A-Za-z_][\w:.-]*)([^<>]*?)(\/?)>|([^<]+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml)) !== null) {
    const [, closing, name, , selfClosing, text] = m;
    const top = stack[stack.length - 1];
    if (text !== undefined) {
      top.text += decode(text);
    } else if (!name) {
      continue;
    } else if (closing) {
      if (stack.length > 1) stack.pop();
    } else {
      const node: XmlNode = { name, text: '', children: [] };
      top.children.push(node);
      if (!selfClosing) stack.push(node);
    }
  }
  for (const node of walk(root)) node.text = node.text.trim();
  return root.children[0] ?? root;
}

function* walk(node: XmlNode): Generator<XmlNode> {
  yield node;
  for (const c of node.children) yield* walk(c);
}

export const xmlChild = (node: XmlNode | undefined, name: string): XmlNode | undefined => node?.children.find((c) => c.name === name);
export const xmlChildren = (node: XmlNode | undefined, name: string): XmlNode[] => node?.children.filter((c) => c.name === name) ?? [];
export const xmlText = (node: XmlNode | undefined, name: string): string | undefined => xmlChild(node, name)?.text || undefined;
/** `<set><item>..</item><item>..</item></set>` as its items. */
export const xmlItems = (node: XmlNode | undefined, set: string): XmlNode[] => xmlChildren(xmlChild(node, set), 'item');

function nameTag(node: XmlNode): string | undefined {
  for (const tag of xmlItems(node, 'tagSet')) if (xmlText(tag, 'key') === 'Name') return xmlText(tag, 'value');
  return undefined;
}

// ── EC2 Query API ────────────────────────────────────────────────────────────

const EC2_VERSION = '2016-11-15';

type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; body: string }) => Promise<{ ok: boolean; status: number; text(): Promise<string> }>;

/** The one thing the EC2 client needs from the paced AWS client. */
export type PacedCaller = Pick<DemoAws, 'call'>;
/** What the S3 route store needs. */
export type RouteObjectStore = Pick<DemoAws, 'getObjectText' | 'putObject'>;
/** Anything that can run an EC2 Query action and hand back the parsed answer. */
export interface Ec2Querier {
  query(action: string, params?: Record<string, string>, tolerate?: (error: unknown) => boolean): Promise<XmlNode | undefined>;
}

export class Ec2Api implements Ec2Querier {
  constructor(
    private readonly aws: PacedCaller,
    private readonly cfg: DemoAwsConfig,
    private readonly fetchImpl: FetchLike = (url, init) => fetch(url, init),
  ) {}

  /** One EC2 action, paced, counted and retried like every other call the demo makes. */
  async query(action: string, params: Record<string, string> = {}, tolerate?: (error: unknown) => boolean): Promise<XmlNode | undefined> {
    const body = new URLSearchParams({ Action: action, Version: EC2_VERSION, ...params }).toString();
    const now = new Date();
    const amzDate = now.toISOString().replace(/[-:]|\.\d{3}/g, '');
    const scope = `${amzDate.slice(0, 8)}/${this.cfg.region}/ec2/aws4_request`;
    return this.aws.call(
      `ec2:${action}`,
      async () => {
        const res = await this.fetchImpl(this.cfg.endpoint, {
          method: 'POST',
          headers: {
            'content-type': 'application/x-www-form-urlencoded; charset=utf-8',
            'x-amz-date': amzDate,
            authorization: `AWS4-HMAC-SHA256 Credential=${this.cfg.accessKeyId}/${scope}, SignedHeaders=content-type;host;x-amz-date, Signature=${'0'.repeat(64)}`,
          },
          body,
        });
        const text = await res.text();
        if (!res.ok) {
          const code = /<Code>([^<]+)<\/Code>/.exec(text)?.[1] ?? `Http${res.status}`;
          const message = /<Message>([^<]*)<\/Message>/.exec(text)?.[1] ?? text.slice(0, 200);
          throw Object.assign(new Error(message), { name: code, $metadata: { httpStatusCode: res.status } });
        }
        return parseXml(text);
      },
      tolerate,
    );
  }
}

function tagSpec(resourceType: string, name: string): Record<string, string> {
  return {
    'TagSpecification.1.ResourceType': resourceType,
    'TagSpecification.1.Tag.1.Key': 'Name',
    'TagSpecification.1.Tag.1.Value': name,
    'TagSpecification.1.Tag.2.Key': 'project',
    'TagSpecification.1.Tag.2.Value': 'web-edge',
  };
}

/** The default route's NAT gateway for each route table in a DescribeRouteTables answer. */
export function defaultRouteTargets(doc: XmlNode | undefined): Map<string, string | undefined> {
  const out = new Map<string, string | undefined>();
  for (const table of xmlItems(doc, 'routeTableSet')) {
    const id = xmlText(table, 'routeTableId');
    if (!id) continue;
    const route = xmlItems(table, 'routeSet').find((r) => xmlText(r, 'destinationCidrBlock') === '0.0.0.0/0');
    const blackhole = xmlText(route, 'state') === 'blackhole';
    out.set(id, route && !blackhole ? xmlText(route, 'natGatewayId') : undefined);
  }
  return out;
}

// ── The actuator ─────────────────────────────────────────────────────────────

export type NetworkMode = 'ec2' | 's3';

/** Does this LocalStack have the EC2 service? (Its health endpoint says so without a paced AWS call.) */
export async function detectNetworkMode(endpoint: string, fetchImpl: (url: string) => Promise<{ ok: boolean; json(): Promise<unknown> }> = (url) => fetch(url)): Promise<NetworkMode> {
  try {
    const res = await fetchImpl(`${endpoint.replace(/\/$/, '')}/_localstack/health`);
    if (!res.ok) return 's3';
    const body = (await res.json()) as { services?: Record<string, string> };
    return /^(available|running)$/.test(body.services?.ec2 ?? '') ? 'ec2' : 's3';
  } catch {
    return 's3';
  }
}

/** Route targets as the model wants them: per zone, a NAT index or -1 when the table has no usable default route. */
export function routesFromTargets(infra: Infra, impairedZone: number, targets: Array<string | undefined>): number[] {
  return targets.map((target, z) => {
    if (!target) return -1;
    const known = infra.natIds.indexOf(target);
    if (known >= 0) return known;
    const byName = NETWORK.natNames.indexOf(target);
    if (byName >= 0) return byName;
    // A NAT gateway this demo did not create: somebody built a new way out. Count
    // it as healthy, and account its traffic to a healthy gateway we do chart.
    return z !== impairedZone ? z : (impairedZone + 1) % ZONE_COUNT;
  });
}

export class NetworkActuator {
  private readonly ec2: Ec2Querier;

  constructor(
    private readonly aws: RouteObjectStore & Partial<PacedCaller>,
    cfg: DemoAwsConfig,
    readonly mode: NetworkMode,
    ec2?: Ec2Querier,
    /** The config bucket the S3 route store lives in; the shared demo bucket when absent. */
    private readonly bucket?: string,
  ) {
    this.ec2 = ec2 ?? new Ec2Api(aws as PacedCaller, cfg);
  }

  /** Find or create the network, then point every private table at `routes`. */
  async ensure(routes: number[]): Promise<Infra> {
    const base = this.mode === 'ec2' ? await this.ensureEc2() : this.s3Infra();
    const infra: Infra = this.bucket ? { ...base, bucket: this.bucket } : base;
    await this.setRoutes(infra, routes, true);
    return infra;
  }

  private s3Infra(): Infra {
    return { mode: 's3', natIds: [...NETWORK.natNames], rtbIds: [...NETWORK.rtbNames], zoneIds: [...DEFAULT_ZONE_IDS] };
  }

  /**
   * Remove everything `ensure` created in EC2 for this run (a run that owns its own
   * account leaves nothing behind). Best effort: every step tolerates "already gone".
   */
  async destroy(infra: Infra): Promise<void> {
    if (infra.mode !== 'ec2' || !infra.vpcId) return;
    const gone = (): boolean => true;
    const vpcFilter = { 'Filter.1.Name': 'vpc-id', 'Filter.1.Value.1': infra.vpcId };
    // The elastic IPs `ensure` allocated for the NAT gateways: the ones recorded at
    // creation, plus whatever the gateways themselves still name (a network found by
    // tag carries no record). Read before the gateways go, released after.
    const allocations = new Set(infra.allocationIds ?? []);
    const nats = await this.ec2.query('DescribeNatGateways', vpcFilter, gone);
    for (const nat of xmlItems(nats, 'natGatewaySet')) {
      const id = xmlText(nat, 'natGatewayId');
      if (!id || !infra.natIds.includes(id)) continue;
      for (const address of xmlItems(nat, 'natGatewayAddressSet')) {
        const allocationId = xmlText(address, 'allocationId');
        if (allocationId) allocations.add(allocationId);
      }
    }
    for (const natId of infra.natIds) await this.ec2.query('DeleteNatGateway', { NatGatewayId: natId }, gone);
    for (const allocationId of allocations) await this.ec2.query('ReleaseAddress', { AllocationId: allocationId }, gone);
    const tables = await this.ec2.query('DescribeRouteTables', vpcFilter, gone);
    for (const table of xmlItems(tables, 'routeTableSet')) {
      const id = xmlText(table, 'routeTableId');
      const associations = xmlItems(table, 'associationSet');
      if (!id || associations.some((a) => xmlText(a, 'main') === 'true')) continue;
      for (const a of associations) {
        const assoc = xmlText(a, 'routeTableAssociationId');
        if (assoc) await this.ec2.query('DisassociateRouteTable', { AssociationId: assoc }, gone);
      }
      await this.ec2.query('DeleteRouteTable', { RouteTableId: id }, gone);
    }
    const subnets = await this.ec2.query('DescribeSubnets', vpcFilter, gone);
    for (const subnet of xmlItems(subnets, 'subnetSet')) {
      const id = xmlText(subnet, 'subnetId');
      if (id) await this.ec2.query('DeleteSubnet', { SubnetId: id }, gone);
    }
    const gateways = await this.ec2.query('DescribeInternetGateways', { 'Filter.1.Name': 'attachment.vpc-id', 'Filter.1.Value.1': infra.vpcId }, gone);
    for (const gateway of xmlItems(gateways, 'internetGatewaySet')) {
      const id = xmlText(gateway, 'internetGatewayId');
      if (!id) continue;
      await this.ec2.query('DetachInternetGateway', { InternetGatewayId: id, VpcId: infra.vpcId }, gone);
      await this.ec2.query('DeleteInternetGateway', { InternetGatewayId: id }, gone);
    }
    await this.ec2.query('DeleteVpc', { VpcId: infra.vpcId }, gone);
  }

  /**
   * Remove a network that `ensure` may have left half built, for a caller that has
   * no `Infra` to hand to `destroy` (the build threw before returning one). The
   * network is found by its Name tag, its NAT gateways by the VPC they are in.
   *
   * ONLY for an account the caller owns outright (a demo run's own sandbox
   * account): after the gateways are gone it releases every elastic IP in the
   * account that is attached to nothing, which is where an address allocated for
   * a gateway that was never created ends up. Best effort, like `destroy`.
   */
  async destroyDiscovered(): Promise<void> {
    if (this.mode !== 'ec2') return;
    const gone = (): boolean => true;
    const vpcs = await this.ec2.query('DescribeVpcs', { 'Filter.1.Name': 'tag:Name', 'Filter.1.Value.1': NETWORK.vpcName }, gone);
    for (const vpc of xmlItems(vpcs, 'vpcSet')) {
      const vpcId = xmlText(vpc, 'vpcId');
      if (!vpcId) continue;
      const nats = await this.ec2.query('DescribeNatGateways', { 'Filter.1.Name': 'vpc-id', 'Filter.1.Value.1': vpcId }, gone);
      const natIds = xmlItems(nats, 'natGatewaySet')
        .filter((n) => !/delet/.test(xmlText(n, 'state') ?? ''))
        .map((n) => xmlText(n, 'natGatewayId'))
        .filter((id): id is string => !!id);
      await this.destroy({ mode: 'ec2', vpcId, natIds, rtbIds: [], zoneIds: [] });
    }
    const addresses = await this.ec2.query('DescribeAddresses', {}, gone);
    for (const address of xmlItems(addresses, 'addressesSet')) {
      const allocationId = xmlText(address, 'allocationId');
      if (allocationId && !xmlText(address, 'associationId')) await this.ec2.query('ReleaseAddress', { AllocationId: allocationId }, gone);
    }
  }

  private async ensureEc2(): Promise<Infra> {
    const zonesDoc = await this.ec2.query('DescribeAvailabilityZones');
    const zoneIds = ZONES.map((zone, i) => {
      const item = xmlItems(zonesDoc, 'availabilityZoneInfo').find((z) => xmlText(z, 'zoneName') === zone);
      return xmlText(item, 'zoneId') ?? DEFAULT_ZONE_IDS[i];
    });

    const vpcs = await this.ec2.query('DescribeVpcs', { 'Filter.1.Name': 'tag:Name', 'Filter.1.Value.1': NETWORK.vpcName });
    let vpcId = xmlText(xmlItems(vpcs, 'vpcSet')[0], 'vpcId');
    if (vpcId) {
      const found = await this.findEc2(vpcId);
      if (found) return { mode: 'ec2', vpcId, zoneIds, ...found };
    }
    if (!vpcId) {
      const created = await this.ec2.query('CreateVpc', { CidrBlock: NETWORK.vpcCidr, ...tagSpec('vpc', NETWORK.vpcName) });
      vpcId = xmlText(xmlChild(created, 'vpc'), 'vpcId');
    }
    if (!vpcId) throw new Error('could not create the demo VPC');

    const igw = await this.ec2.query('CreateInternetGateway', tagSpec('internet-gateway', NETWORK.igwName));
    const igwId = xmlText(xmlChild(igw, 'internetGateway'), 'internetGatewayId') ?? '';
    await this.ec2.query('AttachInternetGateway', { VpcId: vpcId, InternetGatewayId: igwId });
    const publicRtb = await this.ec2.query('CreateRouteTable', { VpcId: vpcId, ...tagSpec('route-table', NETWORK.publicRtbName) });
    const publicRtbId = xmlText(xmlChild(publicRtb, 'routeTable'), 'routeTableId') ?? '';
    await this.ec2.query('CreateRoute', { RouteTableId: publicRtbId, DestinationCidrBlock: '0.0.0.0/0', GatewayId: igwId });

    const natIds: string[] = [];
    const rtbIds: string[] = [];
    const allocationIds: string[] = [];
    for (let z = 0; z < ZONE_COUNT; z += 1) {
      const pub = await this.ec2.query('CreateSubnet', { VpcId: vpcId, CidrBlock: NETWORK.publicCidrs[z], AvailabilityZone: ZONES[z], ...tagSpec('subnet', NETWORK.publicSubnetNames[z]) });
      const pubId = xmlText(xmlChild(pub, 'subnet'), 'subnetId') ?? '';
      await this.ec2.query('AssociateRouteTable', { RouteTableId: publicRtbId, SubnetId: pubId });
      const priv = await this.ec2.query('CreateSubnet', { VpcId: vpcId, CidrBlock: NETWORK.privateCidrs[z], AvailabilityZone: ZONES[z], ...tagSpec('subnet', NETWORK.privateSubnetNames[z]) });
      const privId = xmlText(xmlChild(priv, 'subnet'), 'subnetId') ?? '';
      const eip = await this.ec2.query('AllocateAddress', { Domain: 'vpc' });
      const allocationId = xmlText(eip, 'allocationId') ?? '';
      if (allocationId) allocationIds.push(allocationId);
      const nat = await this.ec2.query('CreateNatGateway', { SubnetId: pubId, AllocationId: allocationId, ...tagSpec('natgateway', NETWORK.natNames[z]) });
      const natId = xmlText(xmlChild(nat, 'natGateway'), 'natGatewayId');
      const rtb = await this.ec2.query('CreateRouteTable', { VpcId: vpcId, ...tagSpec('route-table', NETWORK.rtbNames[z]) });
      const rtbId = xmlText(xmlChild(rtb, 'routeTable'), 'routeTableId');
      if (!natId || !rtbId) throw new Error(`could not create the network for ${ZONES[z]}`);
      await this.ec2.query('AssociateRouteTable', { RouteTableId: rtbId, SubnetId: privId });
      natIds.push(natId);
      rtbIds.push(rtbId);
    }
    return { mode: 'ec2', vpcId, zoneIds, natIds, rtbIds, allocationIds };
  }

  /** The three NAT gateways and private route tables of an existing demo VPC, by Name tag. */
  private async findEc2(vpcId: string): Promise<{ natIds: string[]; rtbIds: string[] } | undefined> {
    const nats = await this.ec2.query('DescribeNatGateways', { 'Filter.1.Name': 'vpc-id', 'Filter.1.Value.1': vpcId });
    const rtbs = await this.ec2.query('DescribeRouteTables', { 'Filter.1.Name': 'vpc-id', 'Filter.1.Value.1': vpcId });
    const natByName = new Map<string, string>();
    for (const n of xmlItems(nats, 'natGatewaySet')) {
      const name = nameTag(n);
      const id = xmlText(n, 'natGatewayId');
      if (name && id && !/delet/.test(xmlText(n, 'state') ?? '')) natByName.set(name, id);
    }
    const rtbByName = new Map<string, string>();
    for (const r of xmlItems(rtbs, 'routeTableSet')) {
      const name = nameTag(r);
      const id = xmlText(r, 'routeTableId');
      if (name && id) rtbByName.set(name, id);
    }
    const natIds = NETWORK.natNames.map((n) => natByName.get(n));
    const rtbIds = NETWORK.rtbNames.map((n) => rtbByName.get(n));
    if (natIds.some((x) => !x) || rtbIds.some((x) => !x)) return undefined;
    return { natIds: natIds as string[], rtbIds: rtbIds as string[] };
  }

  /** Per zone: the NAT index its private table's default route uses, or -1. */
  async readRoutes(infra: Infra, impairedZone: number): Promise<number[]> {
    if (infra.mode === 'ec2') {
      const params: Record<string, string> = {};
      infra.rtbIds.forEach((id, i) => {
        params[`RouteTableId.${i + 1}`] = id;
      });
      const targets = defaultRouteTargets(await this.ec2.query('DescribeRouteTables', params));
      return routesFromTargets(
        infra,
        impairedZone,
        infra.rtbIds.map((id) => targets.get(id)),
      );
    }
    const obj = await this.aws.getObjectText(configBucketOf(infra), NETWORK.routesKey);
    let parsed: Record<string, Record<string, string> | undefined> = {};
    try {
      parsed = obj ? (JSON.parse(obj.text) as typeof parsed) : {};
    } catch {
      parsed = {};
    }
    return routesFromTargets(
      infra,
      impairedZone,
      NETWORK.rtbNames.map((name) => parsed[name]?.['0.0.0.0/0']),
    );
  }

  /** Point each private table's default route at the given NAT gateway. */
  async setRoutes(infra: Infra, routes: number[], create = false): Promise<void> {
    if (infra.mode === 'ec2') {
      const missing = (e: unknown): boolean => /InvalidRoute\.NotFound|InvalidParameterValue|NotFound/.test((e as { name?: string })?.name ?? '');
      for (let z = 0; z < ZONE_COUNT; z += 1) {
        if (routes[z] < 0) continue;
        const params = { RouteTableId: infra.rtbIds[z], DestinationCidrBlock: '0.0.0.0/0', NatGatewayId: infra.natIds[routes[z]] };
        if (create) {
          const exists = (e: unknown): boolean => /RouteAlreadyExists/.test((e as { name?: string })?.name ?? '');
          let existed = false;
          await this.ec2.query('CreateRoute', params, (e) => {
            existed = exists(e);
            return existed;
          });
          if (existed) await this.ec2.query('ReplaceRoute', params);
        } else {
          let absent = false;
          await this.ec2.query('ReplaceRoute', params, (e) => {
            absent = missing(e);
            return absent;
          });
          if (absent) await this.ec2.query('CreateRoute', params);
        }
      }
      return;
    }
    const body: Record<string, Record<string, string>> = {};
    NETWORK.rtbNames.forEach((name, z) => {
      body[name] = routes[z] >= 0 ? { '0.0.0.0/0': NETWORK.natNames[routes[z]] } : {};
    });
    await this.aws.putObject(configBucketOf(infra), NETWORK.routesKey, `${JSON.stringify(body, null, 2)}\n`, 'application/json');
  }
}
