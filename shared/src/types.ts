export type Lang = "ky" | "ru" | "en";
export type Localized = Record<Lang, string>;

export type Role = "TEACHER" | "STUDENT";

export type BuildingCategory =
  | "RESIDENTIAL" | "EDUCATION" | "COMMERCIAL" | "INDUSTRIAL"
  | "PUBLIC" | "PARKS" | "TRANSPORT" | "FUTURISTIC";

export const BUILDING_CATEGORIES: BuildingCategory[] = [
  "RESIDENTIAL", "EDUCATION", "COMMERCIAL", "INDUSTRIAL", "PUBLIC", "PARKS", "TRANSPORT", "FUTURISTIC",
];

export type Subject = "MATH" | "LOGIC" | "ALGORITHMS" | "CS" | "PROGRAMMING" | "IT";
export const SUBJECTS: Subject[] = ["MATH", "LOGIC", "ALGORITHMS", "CS", "PROGRAMMING", "IT"];

export type Difficulty = "BEGINNER" | "INTERMEDIATE" | "ADVANCED" | "EXPERT";
export const DIFFICULTIES: Difficulty[] = ["BEGINNER", "INTERMEDIATE", "ADVANCED", "EXPERT"];

export type QuestionType =
  | "MULTIPLE_CHOICE" | "TRUE_FALSE" | "NUMERIC" | "SHORT_TEXT"
  | "CODE_OUTPUT" | "FIND_ERROR" | "ORDERING" | "IMAGE";
export const QUESTION_TYPES: QuestionType[] = [
  "MULTIPLE_CHOICE", "TRUE_FALSE", "NUMERIC", "SHORT_TEXT", "CODE_OUTPUT", "FIND_ERROR", "ORDERING", "IMAGE",
];

/** Question as sent to a student BEFORE answering — never contains the answer. */
export interface PublicQuestion {
  id: string;
  type: QuestionType;
  /** @deprecated fixed subjects are replaced by teacher courses */
  subject: Subject;
  /** Name of the teacher's course (subject) this question belongs to. */
  courseName: string | null;
  difficulty: Difficulty;
  prompt: string;
  codeSnippet: string | null;
  imageUrl: string | null;
  timeLimitSec: number | null;
  reward: number;
  options: { id: string; text: string }[]; // shuffled for ORDERING
}

export interface AnswerResult {
  correct: boolean;
  goldAwarded: number;
  streakBonus: number;
  researchAwarded: number;
  explanation: string | null;
  correctAnswerText: string;
  newBalance: number;
  streak: number;
  alreadyAnswered?: boolean;
  /** Progress of the city event this answer moved forward (if any). */
  cityEvent?: { kind: string; progress: number; required: number; reward: number; justResolved: boolean } | null;
  /** Points this answer added to the group project. */
  projectPoints?: number;
}

export type LessonMode = "SAME" | "RANDOM" | "BY_DIFFICULTY";
export type LessonStatus = "DRAFT" | "RUNNING" | "PAUSED" | "ENDED";

export interface EconomyConfig {
  rewards: Record<Difficulty, number>;
  streakBonus: number; // every 5 consecutive correct answers
  missionReward: number;
  passiveIncomeMultiplier: number; // 0 disables passive income
  passiveIncomeCapHours: number;
  demolishRefundPercent: number; // 0..100 of total invested
  startingGold: number;
  researchPerCorrect: Record<Difficulty, number>;
}

export interface BuildingDefinitionDTO {
  id: string;
  name: Localized;
  description: Localized;
  category: BuildingCategory;
  assetPath: string;
  price: number;
  footprintW: number;
  footprintD: number;
  minCityLevel: number;
  requiredTech: string | null;
  maxLevel: number;
  incomePerHour: number;
  population: number;
  researchPerHour: number;
}

export interface PlacedBuilding {
  id: string;
  definitionId: string;
  x: number;
  z: number;
  rotation: number; // 0..3 quarter turns
  level: number;
}

export interface TerritoryDTO {
  id: string;
  cx: number; // chunk coords
  cz: number;
  unlocked: boolean;
  cost: number;
}

export interface CityDTO {
  id: string;
  name: string;
  level: number;
  gridSize: number;
  chunkSize: number;
  buildings: PlacedBuilding[];
  territories: TerritoryDTO[];
  population: number;
  incomePerHour: number;
  researchPerHour: number;
  /** 0..100 — homes with services nearby are happier and earn more. */
  happiness: number;
  /** City policy: tax rate in percent. */
  taxRate?: number;
}

export interface WalletDTO { gold: number; researchPoints: number; totalEarned: number }

export interface StudentCardDTO {
  id: string;
  fullName: string;
  avatar: string;
  level: number;
  gold: number;
  buildingCount: number;
  techCount: number;
  correctCount: number;
  online: boolean;
  lastSeenAt: string | null;
  classId: string;
  /** Student login (null for accounts created before logins existed). */
  username: string | null;
}
