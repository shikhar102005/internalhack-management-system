export const nsVenueTypes = {
  LAB: 'Lab',
  ACADEMIC: 'Class Room',
  FOODYS: 'Foodys',
  SMV_PORTICO: 'SMV Portico',
  MH_B_WORKSHOP: 'MH-B Block Workshop',
  CELL: 'Cell',
  MH_MUSIC_ROOM: 'MH-Music Room',
  MH_DANCE_ROOM: 'MH-Dance Room',
} as const;

export type NsVenueType = keyof typeof nsVenueTypes;
export const defaultNsVenueType: NsVenueType = 'ACADEMIC';

export const nsAcademicBlocks = [
  'AL Mudaliyar', 'Center for Bio-Medical Research', 'Center for Disaster and Mitigation Management',
  'Center for Technical Support', 'CO2', 'Gandhi Block', 'GD Naidu', 'Library', 'Main Building',
  'Main Guest House', 'Pearl Research Park', 'Pearl Research Park Annexe', 'Silver Jubilee Tower',
  'Sir M Visvesvaraya', 'SJT - Annexe', 'Souvenir Shop', 'Technology Tower',
  'Technology Tower - Annexe', 'Water Treatment Block',
] as const;

export type NsAcademicBlock = typeof nsAcademicBlocks[number];

const blockAliases = {
  'AL Mudaliyar': ['ALM'],
  'Center for Bio-Medical Research': ['CBMR'],
  'Center for Disaster and Mitigation Management': ['CDMM'],
  'Center for Technical Support': ['CTS'],
  'Gandhi Block': ['GB'],
  'GD Naidu': ['GDN'],
  Library: ['LIB', 'Periyar Library'],
  'Main Building': ['MB'],
  'Pearl Research Park': ['PRP'],
  'Pearl Research Park Annexe': ['PRPA', 'PRP Annexe', 'PRP Annex'],
  'Silver Jubilee Tower': ['SJT'],
  'Sir M Visvesvaraya': ['SMV'],
  'SJT - Annexe': ['SJTA', 'SJT Annexe', 'SJT Annex'],
  'Technology Tower': ['TT'],
  'Technology Tower - Annexe': ['TTA', 'TT Annexe', 'TT Annex'],
} satisfies Partial<Record<NsAcademicBlock, string[]>>;

export const nsWorkCategories = ['LAB', 'Clubs and Chapters', 'Cultural Events', 'Workshop and Conferences'] as const;
export type NsWorkCategory = typeof nsWorkCategories[number];

export function nsOptionKey(value: string) {
  return value.toLowerCase().replace(/[^a-z0-9]/g, '');
}

export function nsAcademicBlockNames(block: NsAcademicBlock): readonly string[] {
  const aliases: Partial<Record<NsAcademicBlock, string[]>> = blockAliases;
  return [block, ...(aliases[block] ?? [])];
}

export function findNsAcademicBlock(value: string): NsAcademicBlock | undefined {
  const key = nsOptionKey(value);
  const blockOrRoom = key.replace(/(?:room)?\d+[a-z]?$/, '');
  return nsAcademicBlocks.find((block) => nsAcademicBlockNames(block).some((name) => {
    const candidate = nsOptionKey(name);
    return candidate === key || candidate === blockOrRoom;
  }));
}

export function findNsWorkCategory(value: string): NsWorkCategory | undefined {
  const exact = nsWorkCategories.find((category) => nsOptionKey(category) === nsOptionKey(value));
  if (exact) return exact;
  if (/\b(?:cultural|dance|music)\b/i.test(value)) return 'Cultural Events';
  if (/\b(?:workshops?|conferences?)\b/i.test(value)) return 'Workshop and Conferences';
  if (/\b(?:clubs?|chapters?|IEEE|ACM)\b/i.test(value)) return 'Clubs and Chapters';
  if (/\b(?:lab|laboratory)\b/i.test(value)) return 'LAB';
}
