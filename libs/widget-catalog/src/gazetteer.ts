// gazetteer.ts — place names the way providers write them → coordinates.
// AWS/GCP/Azure regions, CloudFront edge locations (IATA codes, as they appear in
// CloudFront logs and Datadog aws.cloudfront.* tags), major cities, countries.
// Lookups are case-insensitive and tolerant of separators and common suffixes.
// An unknown place resolves to undefined — the map lists it as unplaced, never guesses.

export type PlaceKind = 'aws' | 'gcp' | 'azure' | 'edge' | 'city' | 'country';

export interface GazetteerHit {
  key: string;
  lat: number;
  lon: number;
  label: string;
  kind: PlaceKind;
}

type Row = [key: string, lat: number, lon: number, label: string];

const AWS: Row[] = [
  ['us-east-1', 38.9, -77.4, 'N. Virginia'], ['us-east-2', 40.4, -82.9, 'Ohio'], ['us-west-1', 37.4, -121.9, 'N. California'], ['us-west-2', 45.6, -122.7, 'Oregon'],
  ['ca-central-1', 45.5, -73.6, 'Montréal'], ['ca-west-1', 51.0, -114.1, 'Calgary'], ['sa-east-1', -23.5, -46.6, 'São Paulo'], ['mx-central-1', 20.6, -100.4, 'Querétaro'],
  ['eu-west-1', 53.3, -6.3, 'Ireland'], ['eu-west-2', 51.5, -0.1, 'London'], ['eu-west-3', 48.9, 2.3, 'Paris'], ['eu-central-1', 50.1, 8.7, 'Frankfurt'], ['eu-central-2', 47.4, 8.5, 'Zürich'],
  ['eu-north-1', 59.3, 18.1, 'Stockholm'], ['eu-south-1', 45.5, 9.2, 'Milan'], ['eu-south-2', 41.6, -0.9, 'Spain'],
  ['ap-northeast-1', 35.7, 139.7, 'Tokyo'], ['ap-northeast-2', 37.6, 127.0, 'Seoul'], ['ap-northeast-3', 34.7, 135.5, 'Osaka'], ['ap-southeast-1', 1.3, 103.8, 'Singapore'],
  ['ap-southeast-2', -33.9, 151.2, 'Sydney'], ['ap-southeast-3', -6.2, 106.8, 'Jakarta'], ['ap-southeast-4', -37.8, 145.0, 'Melbourne'], ['ap-southeast-5', 3.1, 101.7, 'Malaysia'],
  ['ap-southeast-7', 13.8, 100.5, 'Thailand'], ['ap-south-1', 19.1, 72.9, 'Mumbai'], ['ap-south-2', 17.4, 78.5, 'Hyderabad'], ['ap-east-1', 22.3, 114.2, 'Hong Kong'],
  ['me-south-1', 26.1, 50.6, 'Bahrain'], ['me-central-1', 24.5, 54.4, 'UAE'], ['il-central-1', 32.1, 34.8, 'Tel Aviv'], ['af-south-1', -33.9, 18.4, 'Cape Town'],
  ['cn-north-1', 39.9, 116.4, 'Beijing'], ['cn-northwest-1', 38.5, 106.3, 'Ningxia'], ['us-gov-west-1', 45.6, -122.7, 'GovCloud West'], ['us-gov-east-1', 40.4, -82.9, 'GovCloud East'],
  ['global', 38.9, -77.4, 'Global'],
];

const GCP: Row[] = [
  ['us-central1', 41.3, -95.9, 'Iowa'], ['us-east1', 33.2, -80.0, 'S. Carolina'], ['us-east4', 38.9, -77.4, 'N. Virginia'], ['us-east5', 39.96, -83.0, 'Columbus'], ['us-west1', 45.6, -121.2, 'Oregon'],
  ['us-west2', 34.05, -118.2, 'Los Angeles'], ['us-west3', 40.8, -111.9, 'Salt Lake City'], ['us-west4', 36.2, -115.1, 'Las Vegas'], ['us-south1', 32.8, -96.8, 'Dallas'],
  ['northamerica-northeast1', 45.5, -73.6, 'Montréal'], ['northamerica-northeast2', 43.7, -79.4, 'Toronto'], ['southamerica-east1', -23.5, -46.6, 'São Paulo'], ['southamerica-west1', -33.4, -70.6, 'Santiago'],
  ['europe-west1', 50.4, 3.8, 'Belgium'], ['europe-west2', 51.5, -0.1, 'London'], ['europe-west3', 50.1, 8.7, 'Frankfurt'], ['europe-west4', 53.4, 6.8, 'Netherlands'], ['europe-west6', 47.4, 8.5, 'Zürich'],
  ['europe-west8', 45.5, 9.2, 'Milan'], ['europe-west9', 48.9, 2.3, 'Paris'], ['europe-west10', 52.5, 13.4, 'Berlin'], ['europe-west12', 45.1, 7.7, 'Turin'], ['europe-north1', 60.6, 27.2, 'Finland'],
  ['europe-central2', 52.2, 21.0, 'Warsaw'], ['europe-southwest1', 40.4, -3.7, 'Madrid'],
  ['asia-east1', 24.1, 120.7, 'Taiwan'], ['asia-east2', 22.3, 114.2, 'Hong Kong'], ['asia-northeast1', 35.7, 139.7, 'Tokyo'], ['asia-northeast2', 34.7, 135.5, 'Osaka'], ['asia-northeast3', 37.6, 127.0, 'Seoul'],
  ['asia-south1', 19.1, 72.9, 'Mumbai'], ['asia-south2', 28.6, 77.2, 'Delhi'], ['asia-southeast1', 1.3, 103.8, 'Singapore'], ['asia-southeast2', -6.2, 106.8, 'Jakarta'],
  ['australia-southeast1', -33.9, 151.2, 'Sydney'], ['australia-southeast2', -37.8, 145.0, 'Melbourne'], ['me-west1', 32.1, 34.8, 'Tel Aviv'], ['me-central1', 25.3, 51.5, 'Doha'], ['africa-south1', -26.2, 28.0, 'Johannesburg'],
];

const AZURE: Row[] = [
  ['eastus', 37.4, -79.8, 'East US'], ['eastus2', 36.7, -78.4, 'East US 2'], ['centralus', 41.6, -93.6, 'Central US'], ['northcentralus', 41.9, -87.6, 'North Central US'], ['southcentralus', 29.4, -98.5, 'South Central US'],
  ['westus', 37.8, -122.4, 'West US'], ['westus2', 47.2, -119.9, 'West US 2'], ['westus3', 33.4, -112.0, 'West US 3'], ['westcentralus', 41.0, -110.0, 'West Central US'],
  ['canadacentral', 43.7, -79.4, 'Canada Central'], ['canadaeast', 46.8, -71.2, 'Canada East'], ['brazilsouth', -23.5, -46.6, 'Brazil South'], ['mexicocentral', 20.6, -100.4, 'Mexico Central'],
  ['northeurope', 53.3, -6.2, 'North Europe'], ['westeurope', 52.4, 4.9, 'West Europe'], ['uksouth', 50.9, -1.4, 'UK South'], ['ukwest', 51.5, -3.2, 'UK West'], ['francecentral', 48.9, 2.3, 'France Central'],
  ['germanywestcentral', 50.1, 8.7, 'Germany West Central'], ['switzerlandnorth', 47.4, 8.5, 'Switzerland North'], ['norwayeast', 59.9, 10.8, 'Norway East'], ['swedencentral', 60.7, 17.1, 'Sweden Central'],
  ['polandcentral', 52.2, 21.0, 'Poland Central'], ['italynorth', 45.5, 9.2, 'Italy North'], ['spaincentral', 40.4, -3.7, 'Spain Central'],
  ['uaenorth', 25.3, 55.4, 'UAE North'], ['qatarcentral', 25.3, 51.5, 'Qatar Central'], ['israelcentral', 32.1, 34.8, 'Israel Central'], ['southafricanorth', -26.2, 28.0, 'South Africa North'],
  ['eastasia', 22.3, 114.2, 'East Asia'], ['southeastasia', 1.3, 103.8, 'Southeast Asia'], ['japaneast', 35.7, 139.7, 'Japan East'], ['japanwest', 34.7, 135.5, 'Japan West'], ['koreacentral', 37.6, 127.0, 'Korea Central'],
  ['centralindia', 18.5, 73.9, 'Central India'], ['southindia', 13.1, 80.3, 'South India'], ['westindia', 19.1, 72.9, 'West India'], ['australiaeast', -33.9, 151.2, 'Australia East'], ['australiasoutheast', -37.8, 145.0, 'Australia Southeast'],
];

/** CloudFront points of presence by IATA code (the `x-edge-location` prefix). */
const EDGE: Row[] = [
  ['DUB', 53.4, -6.2, 'Dublin'], ['LHR', 51.5, -0.5, 'London'], ['MAN', 53.4, -2.3, 'Manchester'], ['FRA', 50.0, 8.6, 'Frankfurt'], ['MUC', 48.4, 11.8, 'Munich'], ['TXL', 52.5, 13.4, 'Berlin'], ['HAM', 53.6, 10.0, 'Hamburg'],
  ['CDG', 49.0, 2.5, 'Paris'], ['MRS', 43.4, 5.2, 'Marseille'], ['AMS', 52.3, 4.8, 'Amsterdam'], ['BRU', 50.9, 4.5, 'Brussels'], ['MAD', 40.5, -3.6, 'Madrid'], ['BCN', 41.3, 2.1, 'Barcelona'], ['LIS', 38.8, -9.1, 'Lisbon'],
  ['MXP', 45.6, 8.7, 'Milan'], ['FCO', 41.8, 12.2, 'Rome'], ['ZRH', 47.5, 8.6, 'Zürich'], ['VIE', 48.1, 16.6, 'Vienna'], ['PRG', 50.1, 14.3, 'Prague'], ['WAW', 52.2, 21.0, 'Warsaw'], ['BUD', 47.4, 19.3, 'Budapest'],
  ['ARN', 59.7, 17.9, 'Stockholm'], ['CPH', 55.6, 12.6, 'Copenhagen'], ['OSL', 60.2, 11.1, 'Oslo'], ['HEL', 60.3, 25.0, 'Helsinki'], ['ATH', 37.9, 23.9, 'Athens'], ['SOF', 42.7, 23.4, 'Sofia'], ['IST', 41.3, 28.7, 'Istanbul'],
  ['TLV', 32.0, 34.9, 'Tel Aviv'], ['DXB', 25.3, 55.4, 'Dubai'], ['BAH', 26.3, 50.6, 'Bahrain'], ['MCT', 23.6, 58.3, 'Muscat'], ['DOH', 25.3, 51.6, 'Doha'],
  ['IAD', 38.9, -77.5, 'Washington'], ['JFK', 40.6, -73.8, 'New York'], ['EWR', 40.7, -74.2, 'Newark'], ['BOS', 42.4, -71.0, 'Boston'], ['PHL', 39.9, -75.2, 'Philadelphia'], ['ATL', 33.6, -84.4, 'Atlanta'], ['MIA', 25.8, -80.3, 'Miami'],
  ['ORD', 41.98, -87.9, 'Chicago'], ['DFW', 32.9, -97.0, 'Dallas'], ['IAH', 30.0, -95.3, 'Houston'], ['DEN', 39.9, -104.7, 'Denver'], ['PHX', 33.4, -112.0, 'Phoenix'], ['MSP', 44.9, -93.2, 'Minneapolis'], ['CMH', 40.0, -82.9, 'Columbus'],
  ['LAX', 33.9, -118.4, 'Los Angeles'], ['SFO', 37.6, -122.4, 'San Francisco'], ['SJC', 37.4, -121.9, 'San Jose'], ['SEA', 47.4, -122.3, 'Seattle'], ['PDX', 45.6, -122.6, 'Portland'], ['LAS', 36.1, -115.2, 'Las Vegas'], ['SLC', 40.8, -111.98, 'Salt Lake City'],
  ['YYZ', 43.7, -79.6, 'Toronto'], ['YUL', 45.5, -73.7, 'Montréal'], ['YVR', 49.2, -123.2, 'Vancouver'], ['MEX', 19.4, -99.1, 'Mexico City'], ['QRO', 20.6, -100.2, 'Querétaro'],
  ['BOG', 4.7, -74.1, 'Bogotá'], ['LIM', -12.0, -77.1, 'Lima'], ['SCL', -33.4, -70.8, 'Santiago'], ['GRU', -23.4, -46.5, 'São Paulo'], ['GIG', -22.8, -43.2, 'Rio de Janeiro'], ['FOR', -3.8, -38.5, 'Fortaleza'], ['EZE', -34.8, -58.5, 'Buenos Aires'],
  ['NRT', 35.8, 140.4, 'Tokyo'], ['HND', 35.5, 139.8, 'Tokyo'], ['KIX', 34.4, 135.2, 'Osaka'], ['ICN', 37.5, 126.5, 'Seoul'], ['HKG', 22.3, 113.9, 'Hong Kong'], ['TPE', 25.1, 121.2, 'Taipei'],
  ['SIN', 1.4, 103.99, 'Singapore'], ['KUL', 2.7, 101.7, 'Kuala Lumpur'], ['BKK', 13.7, 100.8, 'Bangkok'], ['CGK', -6.1, 106.7, 'Jakarta'], ['MNL', 14.5, 121.0, 'Manila'], ['HAN', 21.2, 105.8, 'Hanoi'],
  ['BOM', 19.1, 72.9, 'Mumbai'], ['DEL', 28.6, 77.1, 'Delhi'], ['MAA', 13.0, 80.2, 'Chennai'], ['BLR', 13.2, 77.7, 'Bengaluru'], ['HYD', 17.2, 78.4, 'Hyderabad'], ['CCU', 22.7, 88.4, 'Kolkata'],
  ['SYD', -33.9, 151.2, 'Sydney'], ['MEL', -37.7, 144.8, 'Melbourne'], ['PER', -31.9, 115.97, 'Perth'], ['AKL', -37.0, 174.8, 'Auckland'],
  ['JNB', -26.1, 28.2, 'Johannesburg'], ['CPT', -33.97, 18.6, 'Cape Town'], ['NBO', -1.3, 36.9, 'Nairobi'], ['LOS', 6.6, 3.3, 'Lagos'], ['CAI', 30.1, 31.4, 'Cairo'],
];

const CITY: Row[] = [
  ['dublin', 53.35, -6.26, 'Dublin'], ['london', 51.5, -0.13, 'London'], ['paris', 48.86, 2.35, 'Paris'], ['frankfurt', 50.11, 8.68, 'Frankfurt'], ['berlin', 52.52, 13.4, 'Berlin'], ['amsterdam', 52.37, 4.9, 'Amsterdam'],
  ['madrid', 40.42, -3.7, 'Madrid'], ['barcelona', 41.39, 2.17, 'Barcelona'], ['lisbon', 38.72, -9.14, 'Lisbon'], ['milan', 45.46, 9.19, 'Milan'], ['rome', 41.9, 12.5, 'Rome'], ['zurich', 47.38, 8.54, 'Zürich'], ['vienna', 48.21, 16.37, 'Vienna'],
  ['prague', 50.08, 14.44, 'Prague'], ['warsaw', 52.23, 21.01, 'Warsaw'], ['stockholm', 59.33, 18.07, 'Stockholm'], ['copenhagen', 55.68, 12.57, 'Copenhagen'], ['oslo', 59.91, 10.75, 'Oslo'], ['helsinki', 60.17, 24.94, 'Helsinki'],
  ['athens', 37.98, 23.73, 'Athens'], ['istanbul', 41.01, 28.98, 'Istanbul'], ['tel aviv', 32.08, 34.78, 'Tel Aviv'], ['dubai', 25.2, 55.27, 'Dubai'], ['riyadh', 24.71, 46.68, 'Riyadh'], ['doha', 25.29, 51.53, 'Doha'],
  ['new york', 40.71, -74.01, 'New York'], ['washington', 38.9, -77.04, 'Washington'], ['boston', 42.36, -71.06, 'Boston'], ['chicago', 41.88, -87.63, 'Chicago'], ['atlanta', 33.75, -84.39, 'Atlanta'], ['miami', 25.76, -80.19, 'Miami'],
  ['dallas', 32.78, -96.8, 'Dallas'], ['houston', 29.76, -95.37, 'Houston'], ['denver', 39.74, -104.99, 'Denver'], ['phoenix', 33.45, -112.07, 'Phoenix'], ['los angeles', 34.05, -118.24, 'Los Angeles'], ['san francisco', 37.77, -122.42, 'San Francisco'],
  ['seattle', 47.61, -122.33, 'Seattle'], ['portland', 45.52, -122.68, 'Portland'], ['toronto', 43.65, -79.38, 'Toronto'], ['montreal', 45.5, -73.57, 'Montréal'], ['vancouver', 49.28, -123.12, 'Vancouver'], ['mexico city', 19.43, -99.13, 'Mexico City'],
  ['bogota', 4.71, -74.07, 'Bogotá'], ['lima', -12.05, -77.04, 'Lima'], ['santiago', -33.45, -70.67, 'Santiago'], ['sao paulo', -23.55, -46.63, 'São Paulo'], ['rio de janeiro', -22.91, -43.17, 'Rio de Janeiro'], ['buenos aires', -34.6, -58.38, 'Buenos Aires'],
  ['tokyo', 35.68, 139.69, 'Tokyo'], ['osaka', 34.69, 135.5, 'Osaka'], ['seoul', 37.57, 126.98, 'Seoul'], ['beijing', 39.9, 116.4, 'Beijing'], ['shanghai', 31.23, 121.47, 'Shanghai'], ['hong kong', 22.32, 114.17, 'Hong Kong'], ['taipei', 25.03, 121.57, 'Taipei'],
  ['singapore', 1.35, 103.82, 'Singapore'], ['kuala lumpur', 3.14, 101.69, 'Kuala Lumpur'], ['bangkok', 13.76, 100.5, 'Bangkok'], ['jakarta', -6.21, 106.85, 'Jakarta'], ['manila', 14.6, 120.98, 'Manila'], ['hanoi', 21.03, 105.85, 'Hanoi'], ['ho chi minh city', 10.82, 106.63, 'Ho Chi Minh City'],
  ['mumbai', 19.08, 72.88, 'Mumbai'], ['delhi', 28.61, 77.21, 'Delhi'], ['bangalore', 12.97, 77.59, 'Bengaluru'], ['bengaluru', 12.97, 77.59, 'Bengaluru'], ['chennai', 13.08, 80.27, 'Chennai'], ['hyderabad', 17.39, 78.49, 'Hyderabad'],
  ['sydney', -33.87, 151.21, 'Sydney'], ['melbourne', -37.81, 144.96, 'Melbourne'], ['perth', -31.95, 115.86, 'Perth'], ['auckland', -36.85, 174.76, 'Auckland'],
  ['johannesburg', -26.2, 28.05, 'Johannesburg'], ['cape town', -33.92, 18.42, 'Cape Town'], ['nairobi', -1.29, 36.82, 'Nairobi'], ['lagos', 6.52, 3.38, 'Lagos'], ['cairo', 30.04, 31.24, 'Cairo'],
];

const COUNTRY: Row[] = [
  ['united states', 39.8, -98.6, 'United States'], ['us', 39.8, -98.6, 'United States'], ['usa', 39.8, -98.6, 'United States'], ['canada', 56.1, -106.3, 'Canada'], ['ca', 56.1, -106.3, 'Canada'], ['mexico', 23.6, -102.6, 'Mexico'], ['mx', 23.6, -102.6, 'Mexico'],
  ['brazil', -14.2, -51.9, 'Brazil'], ['br', -14.2, -51.9, 'Brazil'], ['argentina', -38.4, -63.6, 'Argentina'], ['ar', -38.4, -63.6, 'Argentina'], ['chile', -35.7, -71.5, 'Chile'], ['cl', -35.7, -71.5, 'Chile'], ['colombia', 4.6, -74.3, 'Colombia'], ['co', 4.6, -74.3, 'Colombia'], ['peru', -9.2, -75.0, 'Peru'], ['pe', -9.2, -75.0, 'Peru'],
  ['ireland', 53.4, -8.2, 'Ireland'], ['ie', 53.4, -8.2, 'Ireland'], ['united kingdom', 54.2, -2.9, 'United Kingdom'], ['uk', 54.2, -2.9, 'United Kingdom'], ['gb', 54.2, -2.9, 'United Kingdom'], ['france', 46.6, 2.2, 'France'], ['fr', 46.6, 2.2, 'France'],
  ['germany', 51.2, 10.4, 'Germany'], ['de', 51.2, 10.4, 'Germany'], ['netherlands', 52.1, 5.3, 'Netherlands'], ['nl', 52.1, 5.3, 'Netherlands'], ['belgium', 50.5, 4.5, 'Belgium'], ['be', 50.5, 4.5, 'Belgium'], ['spain', 40.5, -3.7, 'Spain'], ['es', 40.5, -3.7, 'Spain'],
  ['portugal', 39.4, -8.2, 'Portugal'], ['pt', 39.4, -8.2, 'Portugal'], ['italy', 41.9, 12.6, 'Italy'], ['it', 41.9, 12.6, 'Italy'], ['switzerland', 46.8, 8.2, 'Switzerland'], ['ch', 46.8, 8.2, 'Switzerland'], ['austria', 47.5, 14.6, 'Austria'], ['at', 47.5, 14.6, 'Austria'],
  ['poland', 51.9, 19.1, 'Poland'], ['pl', 51.9, 19.1, 'Poland'], ['czechia', 49.8, 15.5, 'Czechia'], ['cz', 49.8, 15.5, 'Czechia'], ['sweden', 60.1, 18.6, 'Sweden'], ['se', 60.1, 18.6, 'Sweden'], ['norway', 60.5, 8.5, 'Norway'], ['no', 60.5, 8.5, 'Norway'],
  ['denmark', 56.3, 9.5, 'Denmark'], ['dk', 56.3, 9.5, 'Denmark'], ['finland', 61.9, 25.7, 'Finland'], ['fi', 61.9, 25.7, 'Finland'], ['greece', 39.1, 21.8, 'Greece'], ['gr', 39.1, 21.8, 'Greece'], ['turkey', 39.0, 35.2, 'Türkiye'], ['tr', 39.0, 35.2, 'Türkiye'],
  ['israel', 31.0, 34.9, 'Israel'], ['il', 31.0, 34.9, 'Israel'], ['united arab emirates', 23.4, 53.8, 'UAE'], ['ae', 23.4, 53.8, 'UAE'], ['uae', 23.4, 53.8, 'UAE'], ['saudi arabia', 23.9, 45.1, 'Saudi Arabia'], ['sa', 23.9, 45.1, 'Saudi Arabia'], ['qatar', 25.4, 51.2, 'Qatar'], ['qa', 25.4, 51.2, 'Qatar'],
  ['egypt', 26.8, 30.8, 'Egypt'], ['eg', 26.8, 30.8, 'Egypt'], ['nigeria', 9.1, 8.7, 'Nigeria'], ['ng', 9.1, 8.7, 'Nigeria'], ['kenya', -0.02, 37.9, 'Kenya'], ['ke', -0.02, 37.9, 'Kenya'], ['south africa', -30.6, 22.9, 'South Africa'], ['za', -30.6, 22.9, 'South Africa'],
  ['india', 20.6, 79.0, 'India'], ['in', 20.6, 79.0, 'India'], ['china', 35.9, 104.2, 'China'], ['cn', 35.9, 104.2, 'China'], ['japan', 36.2, 138.3, 'Japan'], ['jp', 36.2, 138.3, 'Japan'], ['south korea', 35.9, 127.8, 'South Korea'], ['kr', 35.9, 127.8, 'South Korea'],
  ['taiwan', 23.7, 121.0, 'Taiwan'], ['tw', 23.7, 121.0, 'Taiwan'], ['hong kong', 22.3, 114.2, 'Hong Kong'], ['hk', 22.3, 114.2, 'Hong Kong'], ['singapore', 1.35, 103.8, 'Singapore'], ['sg', 1.35, 103.8, 'Singapore'], ['malaysia', 4.2, 101.98, 'Malaysia'], ['my', 4.2, 101.98, 'Malaysia'],
  ['thailand', 15.9, 100.99, 'Thailand'], ['th', 15.9, 100.99, 'Thailand'], ['indonesia', -0.8, 113.9, 'Indonesia'], ['id', -0.8, 113.9, 'Indonesia'], ['philippines', 12.9, 121.8, 'Philippines'], ['ph', 12.9, 121.8, 'Philippines'], ['vietnam', 14.1, 108.3, 'Vietnam'], ['vn', 14.1, 108.3, 'Vietnam'],
  ['australia', -25.3, 133.8, 'Australia'], ['au', -25.3, 133.8, 'Australia'], ['new zealand', -40.9, 174.9, 'New Zealand'], ['nz', -40.9, 174.9, 'New Zealand'],
];

function build(): Map<string, GazetteerHit> {
  const m = new Map<string, GazetteerHit>();
  const add = (rows: Row[], kind: PlaceKind): void => {
    for (const [key, lat, lon, label] of rows) {
      const k = normalizePlace(key);
      if (!m.has(k)) m.set(k, { key: k, lat, lon, label, kind });
    }
  };
  // Priority on collisions: cloud regions, then edge codes, then cities, then countries.
  add(AWS, 'aws');
  add(GCP, 'gcp');
  add(AZURE, 'azure');
  add(EDGE, 'edge');
  add(CITY, 'city');
  add(COUNTRY, 'country');
  return m;
}

let TABLE: Map<string, GazetteerHit> | undefined;

/** Lower-case, strip diacritics, collapse separators; keep hyphens inside region codes. */
export function normalizePlace(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[_\s]+/g, ' ')
    .trim();
}

/** Strip decorations providers add: "eu-west-1 (Ireland)", "region:eu-west-1", "DUB53-C1", "us-east-1a". */
function candidates(name: string): string[] {
  const n = normalizePlace(name);
  const out = new Set<string>([n]);
  out.add(n.replace(/\s*\(.*\)$/, ''));
  out.add(n.replace(/^(region|az|zone|edge|pop|location)\s*[:=]\s*/, ''));
  const m = /^([a-z]{2,3}-[a-z]+-\d)[a-z]$/.exec(n); // availability zone → region
  if (m) out.add(m[1]);
  const edge = /^([a-z]{3})\d*(?:-[a-z0-9]+)?$/.exec(n); // DUB53-C1 → dub
  if (edge) out.add(edge[1]);
  out.add(n.replace(/-/g, ' '));
  return [...out].filter(Boolean);
}

/** Resolve a place the way a provider names it. Undefined when unknown. */
export function resolvePlace(name: string): GazetteerHit | undefined {
  if (typeof name !== 'string' || !name.trim()) return undefined;
  TABLE ??= build();
  for (const c of candidates(name)) {
    const hit = TABLE.get(c);
    if (hit) return hit;
  }
  return undefined;
}

export interface GeoPointLike {
  place: string;
  label?: string;
  lat?: number;
  lon?: number;
}

/** Fill lat/lon for every point that names a known place. Labels are the author's:
 * a map that labels every point is unreadable (the legend row names them all). */
export function resolveGeoPlaces<P extends GeoPointLike, T extends { points: P[] }>(data: T): T {
  const points = data.points.map((p) => {
    if (typeof p.lat === 'number' && typeof p.lon === 'number') return p;
    const hit = resolvePlace(p.place);
    return hit ? { ...p, lat: hit.lat, lon: hit.lon } : p;
  });
  return { ...data, points };
}

export function gazetteerSize(): number {
  TABLE ??= build();
  return TABLE.size;
}
