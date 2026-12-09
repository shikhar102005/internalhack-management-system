export const meetupCategories = [
  ['MOVIE', 'Movie'],
  ['OUTING', 'Outing'],
  ['HOBBY', 'Hobby'],
  ['STUDY', 'Study'],
] as const;

export interface ClubRecord {
  id: string;
  name: string;
  category: string;
  description: string;
  admin: { id: string; fullName: string };
}
