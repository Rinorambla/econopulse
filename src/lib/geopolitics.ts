// Wars, armed conflicts and flashpoints shown on the Visual AI map.
//
// This is an editorial summary of public reporting, not a live feed: there is
// no open, key-less source for conflict data. Every entry states what is
// happening and since when; nothing is scored numerically. `level` is a
// reading of how intense the fighting is, not a fatality count.
//
// Review the list and bump GEOPOLITICS_REVIEWED whenever it is edited.

export const GEOPOLITICS_REVIEWED = '2026-12-17';

export type ConflictLevel = 'high' | 'medium' | 'low';
export type ConflictStatus = 'Escalating' | 'Ongoing' | 'Fragile ceasefire';

export interface Conflict {
  id: string;
  name: string;
  lat: number;
  lon: number;
  region: 'Europe' | 'Middle East' | 'Africa' | 'Asia' | 'Americas';
  type: 'Interstate war' | 'Civil war' | 'Insurgency' | 'Armed gang violence';
  since: number;
  level: ConflictLevel;
  status: ConflictStatus;
  note: string;
  /** Assets and markets the conflict bears on. */
  exposure: string;
}

export interface Flashpoint {
  id: string;
  name: string;
  lat: number;
  lon: number;
  note: string;
  watch: string;
}

export const CONFLICTS: Conflict[] = [
  {
    id: 'ukraine', name: 'Russia – Ukraine', lat: 49.0, lon: 33.0, region: 'Europe', type: 'Interstate war', since: 2022, level: 'high', status: 'Ongoing',
    note: 'Full-scale war since February 2022. There is no ceasefire: strikes on Ukraine’s power grid and ground fighting continue, with short holiday pauses in strikes announced by Russia in mid-December.',
    exposure: 'Natural gas, grains, European defence, the euro',
  },
  {
    id: 'iran', name: 'Iran – United States – Israel', lat: 27.2, lon: 53.5, region: 'Middle East', type: 'Interstate war', since: 2026, level: 'high', status: 'Escalating',
    note: 'Began with US and Israeli strikes on Iran on 28 February 2026. The June ceasefire memorandum has not held: tankers have been hit in and around the Strait of Hormuz and traffic through it remains restricted.',
    exposure: 'Crude oil, LNG, tanker rates, Gulf equities',
  },
  {
    id: 'yemen', name: 'Yemen – Saudi Arabia', lat: 15.4, lon: 44.2, region: 'Middle East', type: 'Civil war', since: 2014, level: 'high', status: 'Escalating',
    note: 'The 2022 truce has collapsed. The Houthis declared an embargo on Saudi-linked shipping in July 2026 and hold Yemen’s Red Sea coast; coalition air strikes on Sanaa and Houthi attacks on Saudi targets intensified in December.',
    exposure: 'Red Sea freight and insurance, Saudi export routes',
  },
  {
    id: 'sudan', name: 'Sudan', lat: 15.5, lon: 32.5, region: 'Africa', type: 'Civil war', since: 2023, level: 'high', status: 'Escalating',
    note: 'The army against the Rapid Support Forces since April 2023. The RSF has opened a front in Blue Nile state and drones struck Khartoum in mid-December; the US is pressing for a humanitarian truce.',
    exposure: 'Gold, stability of the Red Sea coast',
  },
  {
    id: 'drc', name: 'Eastern DR Congo', lat: -2.5, lon: 28.8, region: 'Africa', type: 'Civil war', since: 2022, level: 'high', status: 'Escalating',
    note: 'The Congolese army against Rwanda-backed M23 and allied rebels. Despite the Washington and Doha peace frameworks, a new rebel offensive towards Uvira began in December.',
    exposure: 'Cobalt, coltan, copper, tin',
  },
  {
    id: 'sahel', name: 'Mali – Burkina Faso – Niger', lat: 15.0, lon: -1.0, region: 'Africa', type: 'Insurgency', since: 2012, level: 'high', status: 'Escalating',
    note: 'Jihadist insurgency led by JNIM and Islamic State Sahel Province across the three countries; attacks on army and Russian Africa Corps positions in Mali continue.',
    exposure: 'Gold, uranium (Niger)',
  },
  {
    id: 'ethiopia', name: 'Ethiopia', lat: 13.5, lon: 39.5, region: 'Africa', type: 'Civil war', since: 2023, level: 'high', status: 'Escalating',
    note: 'Fighting between federal and Tigrayan forces resumed in September 2026, straining the 2022 Pretoria agreement, alongside the Fano insurgency in Amhara.',
    exposure: 'Horn of Africa stability, Red Sea access',
  },
  {
    id: 'myanmar', name: 'Myanmar', lat: 21.0, lon: 96.0, region: 'Asia', type: 'Civil war', since: 2021, level: 'high', status: 'Ongoing',
    note: 'Civil war since the 2021 coup. The military has retaken some territory in 2026 with heavy use of air power.',
    exposure: 'Rare earths, tin, regional trade routes',
  },
  {
    id: 'gaza', name: 'Israel – Gaza', lat: 31.4, lon: 34.4, region: 'Middle East', type: 'Interstate war', since: 2023, level: 'medium', status: 'Fragile ceasefire',
    note: 'The October 2025 ceasefire ended large-scale fighting, but Israeli strikes continue and talks on the disarmament of Hamas are deadlocked.',
    exposure: 'Regional risk premium, Israeli assets',
  },
  {
    id: 'lebanon', name: 'Israel – Lebanon', lat: 33.3, lon: 35.5, region: 'Middle East', type: 'Interstate war', since: 2023, level: 'medium', status: 'Fragile ceasefire',
    note: 'Hezbollah joined the regional war in March 2026. A US-brokered framework in June reduced the fighting, but Israel still holds positions in the south and strikes continue.',
    exposure: 'Regional risk premium, Eastern Mediterranean gas',
  },
  {
    id: 'pakafg', name: 'Pakistan – Afghanistan', lat: 30.5, lon: 66.0, region: 'Asia', type: 'Interstate war', since: 2025, level: 'medium', status: 'Ongoing',
    note: 'Pakistan accuses the Taliban government of sheltering the TTP and Baloch militants; the two sides exchanged strikes in early December after an attack on the Reko Diq mine.',
    exposure: 'Pakistan sovereign risk, copper and gold projects',
  },
  {
    id: 'colombia', name: 'Colombia', lat: 8.3, lon: -73.0, region: 'Americas', type: 'Insurgency', since: 1964, level: 'medium', status: 'Escalating',
    note: 'The ELN and FARC dissident groups fight the state and each other, mainly near the Venezuelan border; attacks rose sharply in December.',
    exposure: 'Colombian oil output, the peso',
  },
  {
    id: 'somalia', name: 'Somalia', lat: 3.1, lon: 43.6, region: 'Africa', type: 'Insurgency', since: 2006, level: 'medium', status: 'Escalating',
    note: 'Al-Shabaab remains active in the south and centre, and a dispute between the federal government and South West state turned into open fighting in Baidoa in December.',
    exposure: 'Gulf of Aden shipping',
  },
  {
    id: 'nigeria', name: 'Nigeria', lat: 11.8, lon: 13.2, region: 'Africa', type: 'Insurgency', since: 2009, level: 'medium', status: 'Ongoing',
    note: 'Boko Haram and Islamic State West Africa Province remain active in the north-east; banditry and communal violence continue in the north-west and centre.',
    exposure: 'Nigerian sovereign risk',
  },
  {
    id: 'southsudan', name: 'South Sudan', lat: 7.3, lon: 30.3, region: 'Africa', type: 'Civil war', since: 2013, level: 'medium', status: 'Escalating',
    note: 'Clashes between the army and the SPLA-IO have resumed since 2025; the first national elections were postponed again, to February 2027.',
    exposure: 'Oil exports through Sudan',
  },
  {
    id: 'haiti', name: 'Haiti', lat: 18.55, lon: -72.3, region: 'Americas', type: 'Armed gang violence', since: 2021, level: 'medium', status: 'Ongoing',
    note: 'Armed gangs control much of Port-au-Prince; Haitian police and a UN-backed force launched a new offensive in December.',
    exposure: 'Limited market impact',
  },
  {
    id: 'syria', name: 'Syria', lat: 35.0, lon: 38.5, region: 'Middle East', type: 'Civil war', since: 2011, level: 'low', status: 'Ongoing',
    note: 'Large-scale fighting ended with the fall of the Assad government in December 2024. Islamic State cells remain active and Israeli troops are present in the south.',
    exposure: 'Reconstruction, regional risk premium',
  },
  {
    id: 'mozambique', name: 'Mozambique', lat: -12.3, lon: 39.8, region: 'Africa', type: 'Insurgency', since: 2017, level: 'low', status: 'Ongoing',
    note: 'An Islamic State-linked insurgency persists in Cabo Delgado province; attacks in late November and early December displaced tens of thousands of people.',
    exposure: 'LNG projects in Cabo Delgado',
  },
  {
    id: 'car', name: 'Central African Republic', lat: 6.6, lon: 20.9, region: 'Africa', type: 'Civil war', since: 2012, level: 'low', status: 'Ongoing',
    note: 'Armed groups remain active in several provinces despite successive peace agreements, and the war in Sudan is spilling over the north-eastern border.',
    exposure: 'Limited market impact',
  },
  {
    id: 'thaicam', name: 'Thailand – Cambodia', lat: 14.4, lon: 104.7, region: 'Asia', type: 'Interstate war', since: 2025, level: 'low', status: 'Fragile ceasefire',
    note: 'Border fighting in July and December 2025 killed dozens. The ceasefire of 27 December 2025 has largely held.',
    exposure: 'The baht, tourism',
  },
];

export const FLASHPOINTS: Flashpoint[] = [
  {
    id: 'taiwan', name: 'Taiwan Strait', lat: 24.2, lon: 119.6,
    note: 'Chinese military aircraft and ships operate around Taiwan almost daily. There are no open hostilities.',
    watch: 'Blockade-style drills, US–China export controls, semiconductor supply',
  },
  {
    id: 'scs', name: 'South China Sea', lat: 15.1, lon: 117.8,
    note: 'Chinese coast guard and militia vessels operate around features claimed by the Philippines, which has a mutual defence treaty with the United States.',
    watch: 'Incidents at Scarborough Shoal and Second Thomas Shoal',
  },
  {
    id: 'korea', name: 'Korean Peninsula', lat: 38.3, lon: 127.0,
    note: 'North Korean missile launches continue.',
    watch: 'Long-range missile or nuclear tests, incidents at the border',
  },
  {
    id: 'kashmir', name: 'India – Pakistan (Kashmir)', lat: 34.1, lon: 74.8,
    note: 'Two nuclear-armed states with periodic escalation across the Line of Control.',
    watch: 'Line of Control incidents, the Indus Waters Treaty',
  },
  {
    id: 'essequibo', name: 'Venezuela – Guyana (Essequibo)', lat: 6.6, lon: -59.6,
    note: 'Venezuela claims the oil-rich Essequibo region. A ruling of the International Court of Justice on the border is expected by early 2027, and Caracas says it will not recognise it. US forces captured Nicolás Maduro in January 2026 and remain deployed in the Caribbean.',
    watch: 'The ICJ ruling, offshore oil operations',
  },
];
