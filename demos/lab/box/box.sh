#!/bin/bash
# The demo lab's on-box half (specs/20261003-040000-demo-lab, Build v1). Runs ON the lab instance as
# root; demos/lab/lab.sh ships this directory over SSM Run Command and calls one subcommand.
#
#   up                 MiniStack, the database (RDS API) and the cluster (EKS API), the public forwards
#   shop               the shop's database, users, migrations and services
#   agents             the Landfall Kubernetes agent (Helm) and MySQL agent (Docker), tokens from SSM
#   observe            the pipeline that sends MiniStack's CloudWatch and CloudTrail to the observability instance
#   break <scenario>   schema | config | connlimit
#   fix <scenario>     schema | config
#   reset              the shop back to its starting schema, data and configuration
#   invite <name>      a 4-hour read-only kubeconfig and a read-only MySQL user, into SSM for lab.sh
#   revoke <name>
#   status
set -euo pipefail

LAB=/opt/lab
HERE=$(cd "$(dirname "$0")" && pwd)
REGISTRY=public.ecr.aws/r9i3z7v6
MINISTACK_IMAGE=ministackorg/ministack:1.5.21
SHOP_IMAGE=$REGISTRY/landfall-lab-shop:0.2.2
AGENT_VERSION=0.1.0
LANDFALL_API=https://api.landfalls.ai
REGION=us-east-1
export KUBECONFIG=$LAB/kubeconfig
mkdir -p $LAB/secrets $LAB/ministack
chmod 700 $LAB $LAB/secrets

say() { echo "[lab] $*"; }

# MiniStack's AWS API, local to the box. Its credentials are placeholders; the instance role is used
# only for this lab's own SSM parameters.
ms() { AWS_ACCESS_KEY_ID=test AWS_SECRET_ACCESS_KEY=test aws --region $REGION --endpoint-url http://127.0.0.1:4566 "$@"; }
param_get() { aws ssm get-parameter --region $REGION --name "$1" --with-decryption --query Parameter.Value --output text; }
param_put() { aws ssm put-parameter --region $REGION --name "$1" --type SecureString --overwrite --value "$2" >/dev/null; }

secret() {
  local f=$LAB/secrets/$1
  [ -s "$f" ] || { openssl rand -base64 48 | tr -dc 'A-Za-z0-9' | head -c 32 > "$f"; chmod 600 "$f"; }
  cat "$f"
}

private_ip() {
  local t
  t=$(curl -fsS -X PUT http://169.254.169.254/latest/api/token -H 'X-aws-ec2-metadata-token-ttl-seconds: 60')
  curl -fsS -H "X-aws-ec2-metadata-token: $t" http://169.254.169.254/latest/meta-data/local-ipv4
}

db_container() { docker ps --format '{{.Names}}' | grep -E '^ministack-rds-.*shop-db' | head -1; }
k3s_container() { docker ps --format '{{.Names}}' | grep -E '^ministack-eks-.*-lab$' | head -1; }
db_port() { cat $LAB/db-port; }

mysql_root() {
  local c pw
  c=$(db_container)
  pw=$(docker inspect "$c" --format '{{range .Config.Env}}{{println .}}{{end}}' | sed -n 's/^MYSQL_ROOT_PASSWORD=//p')
  docker exec -i -e MYSQL_PWD="$pw" "$c" mysql -uroot "$@"
}

forward() { # name, public port, local port
  if [ "$(docker inspect -f '{{index .Config.Cmd 1}}' "$1" 2>/dev/null)" != "TCP:127.0.0.1:$3" ]; then
    docker rm -f "$1" >/dev/null 2>&1 || true
    docker run -d --name "$1" --restart unless-stopped --network host alpine/socat:1.8.0.3 \
      "TCP-LISTEN:$2,fork,reuseaddr" "TCP:127.0.0.1:$3" >/dev/null
  fi
}

cmd_up() {
  docker network inspect ms-lab >/dev/null 2>&1 || docker network create ms-lab >/dev/null
  if ! docker ps -a --format '{{.Names}}' | grep -qx ministack; then
    say "starting MiniStack $MINISTACK_IMAGE"
    docker run -d --name ministack --restart unless-stopped --network ms-lab -p 127.0.0.1:4566:4566 \
      -e DOCKER_NETWORK=ms-lab -e MINISTACK_HOST=localhost -e PERSIST_STATE=1 -e STATE_DIR=/data/state \
      -e RDS_PERSIST=1 -v /var/run/docker.sock:/var/run/docker.sock -v $LAB/ministack:/data \
      $MINISTACK_IMAGE >/dev/null
  fi
  docker start ministack >/dev/null
  # After the instance is stopped and started, MiniStack's database and cluster containers are stopped.
  for c in $(docker ps -a --filter name=ministack- --filter status=exited --format '{{.Names}}'); do
    say "starting $c"; docker start "$c" >/dev/null
  done
  for _ in $(seq 60); do ms sts get-caller-identity >/dev/null 2>&1 && break; sleep 2; done
  # MiniStack's CloudTrail records nothing until told to, and forgets that when it restarts.
  curl -fsS -X POST http://127.0.0.1:4566/_ministack/config -H 'content-type: application/json' \
    -d '{"cloudtrail._recording_enabled":"true"}' >/dev/null

  if ! ms rds describe-db-instances --db-instance-identifier shop-db >/dev/null 2>&1; then
    say "creating the database shop-db (MySQL 8.4)"
    ms rds create-db-instance --db-instance-identifier shop-db --engine mysql --engine-version 8.4 \
      --db-instance-class db.t4g.medium --allocated-storage 20 --master-username admin \
      --master-user-password "$(secret rds-master)" >/dev/null
  fi
  for _ in $(seq 90); do
    [ "$(ms rds describe-db-instances --db-instance-identifier shop-db --query 'DBInstances[0].DBInstanceStatus' --output text)" = available ] && [ -n "$(db_container)" ] && break
    sleep 2
  done
  # The API reports the engine's own port; the database is reachable on the host port Docker published.
  docker port "$(db_container)" 3306/tcp | head -1 | sed 's/.*://' > $LAB/db-port
  for _ in $(seq 60); do mysql_root -e 'SELECT 1' >/dev/null 2>&1 && break; sleep 2; done
  mysql_root -e "SET PERSIST require_secure_transport = ON;"
  # The image's network root and MiniStack's master user are not for anyone outside the box.
  mysql_root -e "ALTER USER IF EXISTS 'root'@'%' ACCOUNT LOCK; ALTER USER IF EXISTS 'admin'@'%' ACCOUNT LOCK;"

  # MiniStack keeps a cluster's record across its own restart but not its k3s container, so after the
  # instance has been stopped the cluster has to be created again. lab.sh then redeploys the shop and
  # re-binds the agent, whose token is bound to the old cluster's identity.
  if ms eks describe-cluster --name lab >/dev/null 2>&1 && [ -z "$(k3s_container)" ]; then
    say "cluster recreated: its k3s container did not survive the restart"
    ms eks delete-cluster --name lab >/dev/null
    for _ in $(seq 30); do ms eks describe-cluster --name lab >/dev/null 2>&1 || break; sleep 2; done
  fi
  if ! ms eks describe-cluster --name lab >/dev/null 2>&1; then
    say "creating the cluster lab (k3s)"
    ms eks create-cluster --name lab --role-arn arn:aws:iam::000000000000:role/eks \
      --resources-vpc-config subnetIds=subnet-lab >/dev/null
  fi
  for _ in $(seq 90); do
    [ "$(ms eks describe-cluster --name lab --query cluster.status --output text)" = ACTIVE ] && [ -n "$(k3s_container)" ] && break
    sleep 2
  done
  local k port
  k=$(k3s_container)
  port=$(docker port "$k" 6443/tcp | head -1 | sed 's/.*://')
  for _ in $(seq 60); do docker exec "$k" test -s /etc/rancher/k3s/k3s.yaml && break; sleep 2; done
  docker exec "$k" cat /etc/rancher/k3s/k3s.yaml | sed "s#server: https://127.0.0.1:6443#server: https://127.0.0.1:$port#" > $LAB/kubeconfig
  chmod 600 $LAB/kubeconfig
  for _ in $(seq 60); do kubectl get nodes >/dev/null 2>&1 && break; sleep 2; done

  forward lab-k8s 6443 "$port"
  forward lab-mysql 3306 "$(db_port)"
  kubectl get namespace shop >/dev/null 2>&1 && shop_aws_config || true
  say "up: database on $(db_port), cluster API on $port, public forwards on 6443 and 3306"
}

migrations_configmap() { # extra migration files to include
  local dir
  dir=$(mktemp -d)
  cp $HERE/migrations/*.sql "$dir/"
  for extra in "$@"; do cp "$HERE/$extra" "$dir/${extra#migrations-break-}"; done
  kubectl -n shop create configmap migrations --from-file="$dir" --dry-run=client -o yaml | kubectl apply -f - >/dev/null
  rm -rf "$dir"
}

migrate() {
  local job=migrate-$(date +%s)
  sed "s#__JOB_NAME__#$job#" $HERE/migrate-job.yaml | kubectl apply -f - >/dev/null
  if ! kubectl -n shop wait --for=condition=complete "job/$job" --timeout=240s >/dev/null 2>&1; then
    kubectl -n shop logs "job/$job" --tail=30 || true
    say "migration $job did not complete"; return 1
  fi
  kubectl -n shop logs "job/$job" | grep -E 'Successfully applied|up to date|Migrating' | sed 's/^/  flyway: /' || true
}

ministack_ip() { docker inspect ministack --format '{{(index .NetworkSettings.Networks "ms-lab").IPAddress}}'; }

# The shop's pods reach MiniStack by its address on the ms-lab network, which the k3s container shares.
shop_aws_config() {
  local want have
  want=http://$(ministack_ip):4566
  have=$(kubectl -n shop get configmap lab-aws -o jsonpath='{.data.AWS_ENDPOINT_URL}' 2>/dev/null || true)
  kubectl -n shop create configmap lab-aws --from-literal=AWS_ENDPOINT_URL="$want" --from-literal=AWS_REGION=$REGION \
    --from-literal=AWS_ACCESS_KEY_ID=shop --from-literal=AWS_SECRET_ACCESS_KEY=test \
    --dry-run=client -o yaml | kubectl apply -f - >/dev/null
  if [ -n "$have" ] && [ "$have" != "$want" ]; then
    say "MiniStack moved to $want: restarting the shop"
    kubectl -n shop rollout restart deploy/catalog deploy/checkout-api deploy/loadgen >/dev/null
  fi
}

# A change a person would find in CloudTrail, made by the release tooling's own identity.
release_event() { # parameter, value
  AWS_ACCESS_KEY_ID=release-pipeline AWS_SECRET_ACCESS_KEY=test aws --region $REGION --endpoint-url http://127.0.0.1:4566 \
    ssm put-parameter --name "$1" --type String --overwrite --value "$2" >/dev/null
}

cmd_observe() {
  local obs dir=$LAB/observability ms=http://ministack:4566
  obs=$(param_get /landfall-lab/observability/private-ip)
  rm -rf $dir && mkdir -p $dir && cp -r $HERE/observability/. $dir/
  local aws_env=(-e AWS_ACCESS_KEY_ID=test -e AWS_SECRET_ACCESS_KEY=test -e AWS_REGION=$REGION -e AWS_DEFAULT_REGION=$REGION -e AWS_ENDPOINT_URL=$ms)
  docker rm -f lab-obs-bridge ministack-bridge yace lab-obs-otelcol >/dev/null 2>&1 || true
  docker run -d --name ministack-bridge --restart unless-stopped --network ms-lab "${aws_env[@]}" \
    -v $dir/ministack_bridge.py:/app/ministack_bridge.py:ro python:3.13-slim \
    sh -c 'pip install -q --no-cache-dir boto3==1.40.40 && exec python -u /app/ministack_bridge.py' >/dev/null
  docker run -d --name lab-obs-otelcol --restart unless-stopped --network ms-lab --memory 384m "${aws_env[@]}" \
    -e LOKI_OTLP_ENDPOINT=http://$obs:3100/otlp -e PROM_REMOTE_WRITE=http://$obs:9090/api/v1/write \
    -v $dir/otelcol.yaml:/etc/otelcol/config.yaml:ro otel/opentelemetry-collector-contrib:0.162.0 \
    --config=/etc/otelcol/config.yaml >/dev/null
  say "observability pipeline running: MiniStack CloudWatch and CloudTrail -> $obs (Loki :3100, Prometheus :9090)"
}

cmd_shop() {
  local ip shop_pw landfall_pw
  ip=$(private_ip); shop_pw=$(secret mysql-shop); landfall_pw=$(secret mysql-landfall)
  mysql_root <<SQL
CREATE DATABASE IF NOT EXISTS shop;
CREATE USER IF NOT EXISTS 'shop'@'%' IDENTIFIED BY '$shop_pw' REQUIRE SSL;
GRANT ALL ON shop.* TO 'shop'@'%';
CREATE USER IF NOT EXISTS 'landfall'@'%' IDENTIFIED BY '$landfall_pw' REQUIRE SSL WITH MAX_USER_CONNECTIONS 10;
GRANT PROCESS, REPLICATION CLIENT, REFERENCES ON *.* TO 'landfall'@'%';
GRANT SELECT ON performance_schema.* TO 'landfall'@'%';
GRANT SELECT, EXECUTE ON sys.* TO 'landfall'@'%';
SQL
  kubectl create namespace shop --dry-run=client -o yaml | kubectl apply -f - >/dev/null
  kubectl -n shop create secret generic shop-db --from-literal=DB_HOST="$ip" --from-literal=DB_PORT="$(db_port)" \
    --from-literal=DB_USER=shop --from-literal=DB_PASSWORD="$shop_pw" --from-literal=DB_NAME=shop \
    --dry-run=client -o yaml | kubectl apply -f - >/dev/null
  # The shop always starts from its starting point (V2), whatever state the database was left in.
  mysql_root -e "DROP DATABASE IF EXISTS shop; CREATE DATABASE shop;"
  migrations_configmap
  migrate
  mysql_root -e "GRANT SELECT ON shop.flyway_schema_history TO 'landfall'@'%';"
  shop_aws_config
  sed "s#__SHOP_IMAGE__#$SHOP_IMAGE#" $HERE/shop.yaml | kubectl apply -f - >/dev/null
  kubectl -n shop rollout status deploy/catalog --timeout=180s >/dev/null
  kubectl -n shop rollout status deploy/checkout-api --timeout=180s >/dev/null
  say "shop running"; kubectl -n shop get deploy
}

cmd_agents() {
  local k_token m_token
  k_token=$(param_get /landfall-lab/agent-token/kubernetes)
  m_token=$(param_get /landfall-lab/agent-token/mysql)
  kubectl create namespace landfall --dry-run=client -o yaml | kubectl apply -f - >/dev/null
  kubectl -n landfall create secret generic landfall-agent-token --from-literal=token="$k_token" \
    --dry-run=client -o yaml | kubectl apply -f - >/dev/null
  helm upgrade --install landfall-agent oci://$REGISTRY/charts/landfall-agent --version $AGENT_VERSION \
    --namespace landfall --set landfall.apiUrl=$LANDFALL_API --set landfall.connectionId=lab \
    --set existingSecret=landfall-agent-token --set clusterName=lab --wait --timeout 3m >/dev/null
  kubectl -n landfall rollout restart deploy/landfall-agent >/dev/null
  say "Kubernetes agent installed from $REGISTRY/charts/landfall-agent:$AGENT_VERSION"

  umask 077
  cat > $LAB/secrets/mysql-agent.env <<ENV
LANDFALL_API_URL=$LANDFALL_API
LANDFALL_CONNECTION_ID=shop-db
LANDFALL_TOKEN=$m_token
LANDFALL_AGENT_NAME=lab
LANDFALL_MYSQL_NAME=shop-db
LANDFALL_MYSQL_ENDPOINT=127.0.0.1:$(db_port)
LANDFALL_MYSQL_PASSWORD=$(secret mysql-landfall)
LANDFALL_MYSQL_TLS=skip-verify
ENV
  docker rm -f landfall-mysql-agent >/dev/null 2>&1 || true
  docker run -d --name landfall-mysql-agent --restart unless-stopped --network host \
    -v landfall-mysql-agent:/var/lib/landfall --env-file $LAB/secrets/mysql-agent.env \
    $REGISTRY/landfall-mysql-agent:$AGENT_VERSION >/dev/null
  say "MySQL agent running from $REGISTRY/landfall-mysql-agent:$AGENT_VERSION"
}

cmd_break() {
  case "${1:-}" in
    schema)
      say "deploying migration V3 (amounts in minor units with a currency) ahead of the checkout change"
      release_event /shop/release/schema-version V3
      migrations_configmap migrations-break-V3__amounts_with_currency.sql
      migrate ;;
    config)
      say "rolling catalog onto the read replica's port, which is not there"
      release_event /shop/catalog/db-port 3307
      kubectl -n shop set env deploy/catalog DB_PORT=3307 >/dev/null
      kubectl -n shop annotate deploy/catalog kubernetes.io/change-cause="catalog: read from the replica" --overwrite >/dev/null ;;
    connlimit)
      # Hard to find: nothing crashes on its own and the schema is fine. The shop's database user gets a
      # connection cap (a change someone made to "tighten" it), and a routine redeploy then has more pods
      # than the cap allows connections for, so some fail at start with a misleading "schema check
      # failed" and the rest fail requests intermittently. Kubernetes shows restarts, never a bad image;
      # the only breadcrumb is the release pipeline's CloudTrail event.
      say "capping the shop's database user at 1 connection, then a routine redeploy"
      release_event /shop/db/max-user-connections 1
      mysql_root -e "ALTER USER 'shop'@'%' WITH MAX_USER_CONNECTIONS 1;"
      # A cap only limits NEW connections, so the pods' open ones would carry on; ending them (what a DBA does
      # after a change like this) makes every pod reconnect and compete for one slot.
      mysql_root -N -e "SELECT CONCAT('KILL ', id, ';') FROM information_schema.processlist WHERE user = 'shop'" | mysql_root >/dev/null 2>&1 || true
      kubectl -n shop rollout restart deploy/catalog deploy/checkout-api >/dev/null
      kubectl -n shop annotate deploy/catalog deploy/checkout-api kubernetes.io/change-cause="routine redeploy (config refresh)" --overwrite >/dev/null ;;
    *) echo "break schema|config|connlimit"; exit 2 ;;
  esac
}

cmd_fix() {
  case "${1:-}" in
    schema)
      say "rolling checkout 1.5.0, which writes amount_minor"
      release_event /shop/checkout/total-column amount_minor
      kubectl -n shop set env deploy/checkout-api TOTAL_COLUMN=amount_minor >/dev/null
      kubectl -n shop annotate deploy/checkout-api kubernetes.io/change-cause="checkout 1.5.0 (multi-currency)" --overwrite >/dev/null
      kubectl -n shop rollout status deploy/checkout-api --timeout=180s >/dev/null ;;
    config)
      release_event /shop/catalog/db-port 3306
      kubectl -n shop rollout undo deploy/catalog >/dev/null
      kubectl -n shop rollout status deploy/catalog --timeout=180s >/dev/null ;;
    connlimit)
      release_event /shop/db/max-user-connections 0
      mysql_root -e "ALTER USER 'shop'@'%' WITH MAX_USER_CONNECTIONS 0;"
      kubectl -n shop rollout restart deploy/catalog deploy/checkout-api >/dev/null
      kubectl -n shop rollout status deploy/checkout-api --timeout=180s >/dev/null
      kubectl -n shop rollout status deploy/catalog --timeout=180s >/dev/null ;;
    *) echo "fix schema|config|connlimit"; exit 2 ;;
  esac
  say "fixed $1"
}

cmd_reset() {
  say "resetting the shop"
  mysql_root -e "ALTER USER IF EXISTS 'shop'@'%' WITH MAX_USER_CONNECTIONS 0;" || true
  release_event /shop/db/max-user-connections 0
  release_event /shop/release/schema-version V2
  release_event /shop/catalog/db-port 3306
  kubectl -n shop scale deploy/loadgen --replicas=0 >/dev/null 2>&1 || true
  mysql_root -e "DROP DATABASE IF EXISTS shop; CREATE DATABASE shop;"
  kubectl -n shop delete job -l app=migrations --ignore-not-found >/dev/null
  migrations_configmap
  migrate
  mysql_root -e "GRANT SELECT ON shop.flyway_schema_history TO 'landfall'@'%';"
  kubectl -n shop delete deploy catalog checkout-api loadgen --ignore-not-found >/dev/null
  shop_aws_config
  sed "s#__SHOP_IMAGE__#$SHOP_IMAGE#" $HERE/shop.yaml | kubectl apply -f - >/dev/null
  kubectl -n shop rollout status deploy/checkout-api --timeout=180s >/dev/null
  say "reset done"
}

safe_name() { [[ "${1:-}" =~ ^[a-z][a-z0-9]{1,15}$ ]] || { echo "name: lowercase letters and digits, 2 to 16"; exit 2; }; }

cmd_invite() {
  safe_name "${1:-}"
  local name=$1 pw ca token
  kubectl apply -f - >/dev/null <<YAML
apiVersion: v1
kind: ServiceAccount
metadata: { name: guest-$name, namespace: shop, labels: { landfall-lab/guest: "true" } }
---
apiVersion: rbac.authorization.k8s.io/v1
kind: RoleBinding
metadata: { name: guest-$name-view, namespace: shop, labels: { landfall-lab/guest: "true" } }
roleRef: { apiGroup: rbac.authorization.k8s.io, kind: ClusterRole, name: view }
subjects: [{ kind: ServiceAccount, name: guest-$name, namespace: shop }]
---
apiVersion: rbac.authorization.k8s.io/v1
kind: ClusterRole
metadata: { name: lab-guest-cluster-read, labels: { landfall-lab/guest: "true" } }
rules:
  - { apiGroups: [""], resources: [nodes, namespaces], verbs: [get, list, watch] }
---
apiVersion: rbac.authorization.k8s.io/v1
kind: ClusterRoleBinding
metadata: { name: guest-$name-cluster-read, labels: { landfall-lab/guest: "true" } }
roleRef: { apiGroup: rbac.authorization.k8s.io, kind: ClusterRole, name: lab-guest-cluster-read }
subjects: [{ kind: ServiceAccount, name: guest-$name, namespace: shop }]
YAML
  token=$(kubectl -n shop create token "guest-$name" --duration=4h)
  ca=$(kubectl config view --raw -o jsonpath='{.clusters[0].cluster.certificate-authority-data}')
  pw=$(openssl rand -base64 48 | tr -dc 'A-Za-z0-9' | head -c 24)
  mysql_root <<SQL
DROP USER IF EXISTS 'g_$name'@'%';
CREATE USER 'g_$name'@'%' IDENTIFIED BY '$pw' REQUIRE SSL WITH MAX_USER_CONNECTIONS 5;
GRANT SELECT ON shop.* TO 'g_$name'@'%';
GRANT SELECT ON performance_schema.* TO 'g_$name'@'%';
GRANT PROCESS ON *.* TO 'g_$name'@'%';
SQL
  param_put "/landfall-lab/invites/$name" "$(jq -n --arg ca "$ca" --arg token "$token" --arg pw "$pw" --arg user "g_$name" \
    '{kubernetes:{server:"https://k8s.lab.landfalls.ai:6443",tlsServerName:"kubernetes",ca:$ca,token:$token,namespace:"shop"},mysql:{host:"mysql.lab.landfalls.ai",port:3306,user:$user,password:$pw,database:"shop"}}')"
  say "invited $name (kubeconfig valid 4 hours; MySQL user g_$name)"
}

cmd_revoke() {
  safe_name "${1:-}"
  kubectl -n shop delete serviceaccount "guest-$1" rolebinding "guest-$1-view" --ignore-not-found >/dev/null
  kubectl delete clusterrolebinding "guest-$1-cluster-read" --ignore-not-found >/dev/null
  mysql_root -e "DROP USER IF EXISTS 'g_$1'@'%';"
  aws ssm delete-parameter --region $REGION --name "/landfall-lab/invites/$1" >/dev/null 2>&1 || true
  say "revoked $1"
}

cmd_status() {
  docker ps --format 'table {{.Names}}\t{{.Status}}' | grep -E 'NAMES|ministack|lab-|landfall' || true
  kubectl get nodes 2>/dev/null || true
  kubectl -n shop get deploy,pods 2>/dev/null || true
  kubectl -n landfall get pods 2>/dev/null || true
  docker ps --format '{{.Names}} {{.Status}}' | grep -E 'lab-obs|ministack-bridge' || true
  kubectl -n shop logs deploy/loadgen --tail=3 2>/dev/null || true
}

case "${1:-}" in
  up) cmd_up ;;
  shop) cmd_shop ;;
  agents) cmd_agents ;;
  observe) cmd_observe ;;
  break) cmd_break "${2:-}" ;;
  fix) cmd_fix "${2:-}" ;;
  reset) cmd_reset ;;
  invite) cmd_invite "${2:-}" ;;
  revoke) cmd_revoke "${2:-}" ;;
  status) cmd_status ;;
  *) sed -n 2,16p "$0"; exit 2 ;;
esac
