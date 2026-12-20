// Socket.IO event names shared by client and server.
export const EV = {
  // presence
  STUDENT_ONLINE: "student:online",
  STUDENT_OFFLINE: "student:offline",
  PRESENCE_SNAPSHOT: "presence:snapshot",
  // lesson lifecycle
  LESSON_STARTED: "lesson:started",
  LESSON_PAUSED: "lesson:paused",
  LESSON_RESUMED: "lesson:resumed",
  LESSON_ENDED: "lesson:ended",
  QUESTION_PUBLISHED: "question:published",
  ANSWER_SUBMITTED: "answer:submitted",
  // economy & city
  GOLD_AWARDED: "gold:awarded",
  WALLET_UPDATED: "wallet:updated",
  BUILDING_PURCHASED: "building:purchased",
  TECH_UNLOCKED: "tech:unlocked",
  CITY_UPDATED: "city:updated",
  STUDENT_UPDATED: "student:updated", // card stats changed
  STUDENT_JOINED: "student:joined",
  MISSION_COMPLETED: "mission:completed",
  ACHIEVEMENT_UNLOCKED: "achievement:unlocked",
  // tests given to a group
  TESTS_CHANGED: "tests:changed",
  TRADES_CHANGED: "trades:changed",
  TRADE_DONE: "trade:done",
  CITY_REACTION: "city:reaction",
  HOMEWORK_CHANGED: "homework:changed",
  HOMEWORK_SUBMITTED: "homework:submitted",
  // group project & city events
  PROJECT_UPDATED: "project:updated",
  PROJECT_STAGE: "project:stage",
  CITY_EVENT: "city:event",
  // client → server
  WATCH_CITY: "city:watch",
  UNWATCH_CITY: "city:unwatch",
  WATCH_CLASS: "class:watch",
} as const;
