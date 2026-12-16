import type { Difficulty, Localized, Subject } from "./types.js";

export type TechCategory =
  | "ARCHITECTURE" | "ENGINEERING" | "MATHEMATICS" | "PROGRAMMING" | "AI"
  | "ROBOTICS" | "ENERGY" | "ENVIRONMENT" | "TRANSPORT" | "SCIENCE";

export interface KnowledgeRequirement {
  subject: Subject;
  count: number; // correct answers needed
  minDifficulty?: Difficulty; // e.g. "algorithm challenges" = ADVANCED+ algorithms
}

export interface TechSeed {
  id: string;
  category: TechCategory;
  tier: number;
  name: Localized;
  description: Localized;
  researchCost: number;
  knowledge: KnowledgeRequirement[];
  prerequisites: string[];
  /** Grid position in the research-tree view (column = category, row = tier). */
  col: number;
  row: number;
}

const L = (en: string, ru: string, ky: string): Localized => ({ en, ru, ky });

export const TECH_CATEGORY_NAMES: Record<TechCategory, Localized> = {
  ARCHITECTURE: L("Architecture", "Архитектура", "Архитектура"),
  ENGINEERING: L("Engineering", "Инженерия", "Инженерия"),
  MATHEMATICS: L("Mathematics", "Математика", "Математика"),
  PROGRAMMING: L("Programming", "Программирование", "Программалоо"),
  AI: L("Artificial Intelligence", "Искусственный интеллект", "Жасалма интеллект"),
  ROBOTICS: L("Robotics", "Робототехника", "Робототехника"),
  ENERGY: L("Renewable Energy", "Возобновляемая энергия", "Кайра жаралуучу энергия"),
  ENVIRONMENT: L("Environmental Technology", "Экотехнологии", "Экологиялык технология"),
  TRANSPORT: L("Smart Transportation", "Умный транспорт", "Акылдуу транспорт"),
  SCIENCE: L("Advanced Science", "Передовая наука", "Алдыңкы илим"),
};

export const TECHS: TechSeed[] = [
  { id: "architecture_1", category: "ARCHITECTURE", tier: 1, col: 0, row: 0, researchCost: 40, prerequisites: [], knowledge: [{ subject: "MATH", count: 3 }], name: L("Urban Planning", "Градостроительство", "Шаар куруу"), description: L("Unlocks villas and apartment buildings.", "Открывает виллы и жилые дома.", "Виллаларды жана көп кабаттуу үйлөрдү ачат.") },
  { id: "architecture_2", category: "ARCHITECTURE", tier: 2, col: 0, row: 1, researchCost: 120, prerequisites: ["architecture_1"], knowledge: [{ subject: "MATH", count: 6 }], name: L("Modern Architecture", "Современная архитектура", "Заманбап архитектура"), description: L("Unlocks residential complexes.", "Открывает жилые комплексы.", "Турак-жай комплекстерин ачат.") },
  { id: "architecture_3", category: "ARCHITECTURE", tier: 3, col: 0, row: 2, researchCost: 300, prerequisites: ["architecture_2", "engineering_2"], knowledge: [{ subject: "MATH", count: 10 }, { subject: "LOGIC", count: 4 }], name: L("Skyscraper Design", "Проектирование небоскрёбов", "Асман тирегичтерди долбоорлоо"), description: L("Unlocks skyscrapers and towers.", "Открывает небоскрёбы и башни.", "Асман тирегичтерди жана мунараларды ачат.") },

  { id: "engineering_1", category: "ENGINEERING", tier: 1, col: 1, row: 0, researchCost: 50, prerequisites: [], knowledge: [{ subject: "LOGIC", count: 3 }], name: L("Basic Engineering", "Основы инженерии", "Инженериянын негиздери"), description: L("Unlocks small factories and power plants.", "Открывает фабрики и электростанции.", "Фабрикаларды жана электр станцияларын ачат.") },
  { id: "engineering_2", category: "ENGINEERING", tier: 2, col: 1, row: 1, researchCost: 150, prerequisites: ["engineering_1"], knowledge: [{ subject: "LOGIC", count: 5 }, { subject: "MATH", count: 4 }], name: L("Industrial Engineering", "Промышленная инженерия", "Өнөр жай инженериясы"), description: L("Unlocks plants and R&D centers.", "Открывает заводы и R&D-центры.", "Заводдорду жана изилдөө борборлорун ачат.") },
  { id: "engineering_3", category: "ENGINEERING", tier: 3, col: 1, row: 2, researchCost: 350, prerequisites: ["engineering_2"], knowledge: [{ subject: "LOGIC", count: 9 }], name: L("Heavy Industry", "Тяжёлая промышленность", "Оор өнөр жай"), description: L("Unlocks the industrial complex.", "Открывает промышленный комплекс.", "Өнөр жай комплексин ачат.") },

  { id: "mathematics_1", category: "MATHEMATICS", tier: 1, col: 2, row: 0, researchCost: 40, prerequisites: [], knowledge: [{ subject: "MATH", count: 4 }], name: L("Applied Mathematics", "Прикладная математика", "Колдонмо математика"), description: L("Unlocks banks, labs and universities.", "Открывает банки, лаборатории, университеты.", "Банктарды, лабораторияларды, университеттерди ачат.") },
  { id: "mathematics_2", category: "MATHEMATICS", tier: 2, col: 2, row: 1, researchCost: 160, prerequisites: ["mathematics_1"], knowledge: [{ subject: "MATH", count: 8, minDifficulty: "INTERMEDIATE" }], name: L("Statistics", "Статистика", "Статистика"), description: L("+10% research from education buildings.", "+10% к исследованиям от учебных зданий.", "Окуу имараттарынан +10% изилдөө.") },

  { id: "programming_1", category: "PROGRAMMING", tier: 1, col: 3, row: 0, researchCost: 50, prerequisites: [], knowledge: [{ subject: "PROGRAMMING", count: 3 }], name: L("Programming Basics", "Основы программирования", "Программалоонун негиздери"), description: L("Unlocks Technology (IT) centers.", "Открывает IT-центры.", "IT борборлорун ачат.") },
  { id: "programming_2", category: "PROGRAMMING", tier: 2, col: 3, row: 1, researchCost: 160, prerequisites: ["programming_1"], knowledge: [{ subject: "PROGRAMMING", count: 6 }, { subject: "ALGORITHMS", count: 3 }], name: L("Software Engineering", "Программная инженерия", "Программалык инженерия"), description: L("Unlocks the CS institute and electronics.", "Открывает институт информатики и электронику.", "Информатика институтун жана электрониканы ачат.") },

  { id: "ai_1", category: "AI", tier: 1, col: 4, row: 1, researchCost: 250, prerequisites: ["programming_2"], knowledge: [{ subject: "ALGORITHMS", count: 5 }, { subject: "CS", count: 4 }], name: L("Machine Learning", "Машинное обучение", "Машиналык окутуу"), description: L("Unlocks the AI research center.", "Открывает центр исследований ИИ.", "ЖИ изилдөө борборун ачат.") },
  { id: "ai_2", category: "AI", tier: 2, col: 4, row: 2, researchCost: 500, prerequisites: ["ai_1", "transport_1"], knowledge: [{ subject: "ALGORITHMS", count: 9 }, { subject: "CS", count: 7 }], name: L("Smart City AI", "ИИ умного города", "Акылдуу шаар ЖИ"), description: L("Unlocks Smart City HQ.", "Открывает штаб умного города.", "Акылдуу шаар штабын ачат.") },

  { id: "robotics_1", category: "ROBOTICS", tier: 1, col: 5, row: 1, researchCost: 300, prerequisites: ["programming_1", "engineering_2"], knowledge: [{ subject: "PROGRAMMING", count: 10 }, { subject: "ALGORITHMS", count: 3, minDifficulty: "ADVANCED" }], name: L("Robotics", "Робототехника", "Робототехника"), description: L("Unlocks robotics factories and academy.", "Открывает заводы и академию робототехники.", "Робототехника заводдорун жана академиясын ачат.") },
  { id: "robotics_2", category: "ROBOTICS", tier: 2, col: 5, row: 2, researchCost: 450, prerequisites: ["robotics_1"], knowledge: [{ subject: "PROGRAMMING", count: 12 }], name: L("Autonomous Systems", "Автономные системы", "Автономдуу системалар"), description: L("Unlocks the robotics laboratory.", "Открывает лабораторию робототехники.", "Робототехника лабораториясын ачат.") },

  { id: "energy_1", category: "ENERGY", tier: 1, col: 6, row: 1, researchCost: 200, prerequisites: ["engineering_1"], knowledge: [{ subject: "IT", count: 4 }, { subject: "MATH", count: 4 }], name: L("Solar & Wind", "Солнце и ветер", "Күн жана шамал"), description: L("Unlocks solar and wind power.", "Открывает солнечную и ветровую энергию.", "Күн жана шамал энергиясын ачат.") },
  { id: "environment_1", category: "ENVIRONMENT", tier: 1, col: 7, row: 0, researchCost: 80, prerequisites: [], knowledge: [{ subject: "LOGIC", count: 3 }, { subject: "IT", count: 2 }], name: L("Ecology", "Экология", "Экология"), description: L("Unlocks water treatment and botanical garden.", "Открывает водоочистку и ботанический сад.", "Суу тазалоону жана ботаникалык бакты ачат.") },
  { id: "transport_1", category: "TRANSPORT", tier: 1, col: 8, row: 0, researchCost: 100, prerequisites: [], knowledge: [{ subject: "ALGORITHMS", count: 3 }], name: L("Route Optimization", "Оптимизация маршрутов", "Каттамдарды оптималдаштыруу"), description: L("Unlocks the transportation station.", "Открывает транспортную станцию.", "Транспорт бекетин ачат.") },

  { id: "science_1", category: "SCIENCE", tier: 1, col: 9, row: 1, researchCost: 300, prerequisites: ["mathematics_2"], knowledge: [{ subject: "CS", count: 6 }, { subject: "MATH", count: 8 }], name: L("Physics Lab", "Физическая лаборатория", "Физика лабораториясы"), description: L("Prepares space research.", "Готовит космические исследования.", "Космос изилдөөсүнө даярдайт.") },
  { id: "science_2", category: "SCIENCE", tier: 2, col: 9, row: 2, researchCost: 700, prerequisites: ["science_1", "ai_1"], knowledge: [{ subject: "CS", count: 10 }, { subject: "MATH", count: 12, minDifficulty: "INTERMEDIATE" }], name: L("Space Science", "Космическая наука", "Космос илими"), description: L("Unlocks the space center and tech tower.", "Открывает космический центр и башню технологий.", "Космос борборун жана технология мунарасын ачат.") },
];
