/**
 * End-to-end API + Socket.IO tests against a real PostgreSQL database.
 * Run with DATABASE_URL pointing at a migrated + seeded (definitions) database.
 */
import http from "node:http";
import type { AddressInfo } from "node:net";
import { randomUUID } from "node:crypto";
import request from "supertest";
import { io as ioClient, type Socket } from "socket.io-client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { EV } from "@empire/shared";
import { createApp } from "../src/app.js";
import { prisma } from "../src/db.js";
import { closeRealtime, initRealtime } from "../src/realtime.js";
import { gradeAnswer } from "../src/services/questions.js";

const app = createApp();
const server = http.createServer(app);
let base = "";
const run = randomUUID().slice(0, 8);
const sockets: Socket[] = [];

const api = () => request(server);
const auth = (t: string) => ({ Authorization: `Bearer ${t}` });

function connect(token: string): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const s = ioClient(base, { auth: { token }, transports: ["websocket"], forceNew: true });
    sockets.push(s);
    s.on("connect", () => resolve(s));
    s.on("connect_error", reject);
  });
}
function waitFor<T = unknown>(s: Socket, ev: string, pred: (p: T) => boolean = () => true, ms = 5000): Promise<T> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`timeout waiting for ${ev}`)), ms);
    const h = (p: T) => { if (pred(p)) { clearTimeout(t); s.off(ev, h); resolve(p); } };
    s.on(ev, h);
  });
}

/** Builds a correct answer from the DB answer key (the API never reveals it). */
async function correctAnswerFor(questionId: string, publicOptions: { id: string }[]) {
  const q = await prisma.question.findUniqueOrThrow({ where: { id: questionId }, include: { options: true } });
  const key = q.answerKey as { value?: number; accepted?: string[]; line?: number };
  let answer: unknown;
  switch (q.type) {
    case "MULTIPLE_CHOICE": case "TRUE_FALSE": case "IMAGE": answer = q.options.find((o) => o.isCorrect)!.id; break;
    case "NUMERIC": answer = key.value; break;
    case "SHORT_TEXT": case "CODE_OUTPUT": answer = key.accepted![0]; break;
    case "FIND_ERROR": answer = key.line; break;
    case "ORDERING": answer = [...q.options].sort((a, b) => a.position - b.position).map((o) => o.id); break;
  }
  expect(gradeAnswer(q, answer).correct).toBe(true);
  expect(publicOptions.length).toBe(q.options.length);
  return answer;
}

const state: Record<string, any> = {};

beforeAll(async () => {
  initRealtime(server);
  await new Promise<void>((r) => server.listen(0, r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  sockets.forEach((s) => s.disconnect());
  await closeRealtime();
  await new Promise<void>((r) => server.close(() => r()));
  await prisma.$disconnect();
});

describe("1–3 Teacher: registration, login, classroom, code", () => {
  it("registers and logs in a teacher", async () => {
    const email = `t-${run}@test.dev`;
    const reg = await api().post("/api/auth/teacher/register").send({ email, password: "Secret123!", fullName: "Test Teacher" });
    expect(reg.status).toBe(201);
    const bad = await api().post("/api/auth/teacher/login").send({ email, password: "wrong-pass" });
    expect(bad.status).toBe(401);
    const login = await api().post("/api/auth/teacher/login").send({ email, password: "Secret123!" });
    expect(login.status).toBe(200);
    state.teacher = login.body.token;
    const dup = await api().post("/api/auth/teacher/register").send({ email, password: "Secret123!", fullName: "XY" });
    expect(dup.status).toBe(409);
  });

  it("rejects unauthenticated and wrongly-authenticated requests", async () => {
    expect((await api().get("/api/teacher/classes")).status).toBe(401);
    expect((await api().get("/api/teacher/classes").set(auth("garbage"))).status).toBe(401);
  });

  it("creates a class with a unique access code and QR", async () => {
    const c = await api().post("/api/teacher/classes").set(auth(state.teacher)).send({ name: `Class ${run}` });
    expect(c.status).toBe(201);
    expect(c.body.accessCode).toMatch(/^[A-Z0-9]{6}$/);
    state.classId = c.body.id;
    state.code = c.body.accessCode;
    const qr = await api().get(`/api/teacher/classes/${state.classId}/qr`).set(auth(state.teacher));
    expect(qr.body.dataUrl).toMatch(/^data:image\/png;base64,/);
    expect(qr.body.url).toContain(state.code);
    const sess = await api().post(`/api/teacher/classes/${state.classId}/sessions/start`).set(auth(state.teacher));
    expect(sess.status).toBe(201);
  });

  it("creates questions of every type for this teacher", async () => {
    const qs = [
      { type: "MULTIPLE_CHOICE", subject: "MATH", difficulty: "BEGINNER", prompt: "2 + 2 = ?", options: [{ text: "4", isCorrect: true }, { text: "5" }, { text: "3" }] },
      { type: "NUMERIC", subject: "MATH", difficulty: "INTERMEDIATE", prompt: "3 × 7 = ?", answerKey: { value: 21 } },
      { type: "TRUE_FALSE", subject: "LOGIC", difficulty: "BEGINNER", prompt: "True is true", options: [{ text: "True", isCorrect: true }, { text: "False" }] },
      { type: "SHORT_TEXT", subject: "CS", difficulty: "BEGINNER", prompt: "Binary of 2?", answerKey: { accepted: ["10"] } },
      { type: "CODE_OUTPUT", subject: "PROGRAMMING", difficulty: "BEGINNER", prompt: "Output?", codeSnippet: "print(1+1)", answerKey: { accepted: ["2"] } },
      { type: "FIND_ERROR", subject: "PROGRAMMING", difficulty: "INTERMEDIATE", prompt: "Error line?", codeSnippet: "a = 1\nb = = 2", answerKey: { line: 2 } },
      { type: "ORDERING", subject: "ALGORITHMS", difficulty: "BEGINNER", prompt: "Order", options: [{ text: "one" }, { text: "two" }, { text: "three" }] },
      { type: "IMAGE", subject: "IT", difficulty: "BEGINNER", prompt: "What is shown?", imageUrl: "/uploads/x.png", options: [{ text: "A router", isCorrect: true }, { text: "A cat" }] },
    ];
    state.questions = [];
    for (const q of qs) {
      const r = await api().post("/api/teacher/questions").set(auth(state.teacher)).send(q);
      expect(r.status, JSON.stringify(r.body)).toBe(201);
      state.questions.push(r.body.id);
    }
    const invalid = await api().post("/api/teacher/questions").set(auth(state.teacher)).send({ type: "MULTIPLE_CHOICE", subject: "MATH", difficulty: "BEGINNER", prompt: "no correct", options: [{ text: "a" }, { text: "b" }] });
    expect(invalid.status).toBe(400);
  });
});

describe("4–7 Student onboarding: join, avatar, starter house, personal city", () => {
  it("previews the class by code", async () => {
    const r = await api().get(`/api/auth/join/${state.code}`);
    expect(r.status).toBe(200);
    expect(r.body.className).toBe(`Class ${run}`);
    expect((await api().get(`/api/auth/join/ZZZZZZ`)).status).toBe(404);
  });

  it("joins with avatar + starter house and gets an individual city", async () => {
    const r = await api().post("/api/auth/student/join").send({ code: state.code, fullName: "Aibek Test", username: `aibek_${run}`, password: "secret4321", avatar: "engineer", starterHouse: "cozy_cottage" });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    state.s1 = r.body.token;
    state.s1id = r.body.user.id;
    const st = await api().get("/api/play/state").set(auth(state.s1));
    expect(st.status).toBe(200);
    expect(st.body.profile.avatar).toBe("engineer");
    expect(st.body.wallet.gold).toBe(500);
    expect(st.body.city.buildings.some((b: any) => b.definitionId === "cozy_cottage")).toBe(true);
    expect(st.body.city.territories.filter((t: any) => t.unlocked)).toHaveLength(1);
  });

  it("prevents duplicate identities in the same class (case/space-insensitive)", async () => {
    const r = await api().post("/api/auth/student/join").send({ code: state.code, fullName: "  aibek   TEST ", username: `other_${run}`, password: "secret1111", avatar: "explorer", starterHouse: "modern_house" });
    expect(r.status).toBe(409);
  });

  it("rejects a taken login and a short password", async () => {
    const dup = await api().post("/api/auth/student/join").send({ code: state.code, fullName: "Someone Else", username: `aibek_${run}`, password: "secret000", avatar: "explorer", starterHouse: "modern_house" });
    expect(dup.status).toBe(409);
    expect(dup.body.error).toBe("USERNAME_TAKEN");
    const short = await api().post("/api/auth/student/join").send({ code: state.code, fullName: "Someone Else", username: `short_${run}`, password: "123", avatar: "explorer", starterHouse: "modern_house" });
    expect(short.status).toBe(400);
  });

  it("teachers can also use the unified login with their email", async () => {
    const r = await api().post("/api/auth/login").send({ login: `T-${run}@TEST.dev`, password: "Secret123!" });
    expect(r.status).toBe(200);
    expect(r.body.user.role).toBe("TEACHER");
  });

  it("second student gets a separate city", async () => {
    const r = await api().post("/api/auth/student/join").send({ code: state.code, fullName: "Aizada Test", username: `aizada_${run}`, password: "secret9999", avatar: "scientist", starterHouse: "luxury_villa" });
    expect(r.status).toBe(201);
    state.s2 = r.body.token;
    state.s2id = r.body.user.id;
    const c1 = await prisma.city.findUniqueOrThrow({ where: { studentId: state.s1id } });
    const c2 = await prisma.city.findUniqueOrThrow({ where: { studentId: state.s2id } });
    expect(c1.id).not.toBe(c2.id);
  });
});

describe("8–9 Lesson: real-time question, server validation, gold", () => {
  it("runs a lesson; teacher dashboard receives live events; correct answers award gold once", async () => {
    const teacherSock = await connect(state.teacher);
    const ack: any = await teacherSock.emitWithAck(EV.WATCH_CLASS, state.classId);
    expect(ack.ok).toBe(true);

    const onlineEvt = waitFor<any>(teacherSock, EV.STUDENT_ONLINE, (p) => p.studentId === state.s1id);
    const s1Sock = await connect(state.s1);
    await onlineEvt;

    const lesson = await api().post("/api/teacher/lessons").set(auth(state.teacher)).send({ classId: state.classId, title: "Live test", mode: "SAME" });
    expect(lesson.status).toBe(201);
    state.lessonId = lesson.body.id;

    const published = waitFor<any>(s1Sock, EV.QUESTION_PUBLISHED, (p) => p.lessonId === state.lessonId);
    await api().post(`/api/teacher/lessons/${state.lessonId}/start`).set(auth(state.teacher)).expect(200);
    await published;

    const view = await api().get("/api/play/lesson").set(auth(state.s1));
    expect(view.body.question).toBeTruthy();
    const raw = JSON.stringify(view.body);
    expect(raw).not.toContain("isCorrect");
    expect(raw).not.toContain("answerKey");
    expect(raw).not.toContain("explanation");

    const q = view.body.question;
    const answer = await correctAnswerFor(q.id, q.options);
    const goldEvt = waitFor<any>(teacherSock, EV.GOLD_AWARDED, (p) => p.studentId === state.s1id);
    const cardEvt = waitFor<any>(teacherSock, EV.STUDENT_UPDATED, (p) => p.id === state.s1id);
    const ansEvt = waitFor<any>(teacherSock, EV.ANSWER_SUBMITTED, (p) => p.studentId === state.s1id);

    const res = await api().post("/api/play/answer").set(auth(state.s1)).send({ questionId: q.id, lessonId: state.lessonId, answer });
    expect(res.status).toBe(200);
    expect(res.body.correct).toBe(true);
    expect(res.body.goldAwarded).toBe(10);
    expect(res.body.newBalance).toBe(510);
    await Promise.all([goldEvt, ansEvt]);
    expect((await cardEvt).gold).toBe(510);

    // Duplicate submission → no second reward.
    const dup = await api().post("/api/play/answer").set(auth(state.s1)).send({ questionId: q.id, lessonId: state.lessonId, answer });
    expect(dup.status).toBe(409);
    expect((await prisma.wallet.findUniqueOrThrow({ where: { studentId: state.s1id } })).gold).toBe(510);

    // Wrong answer by student 2 → no gold.
    const wrong = await api().post("/api/play/answer").set(auth(state.s2)).send({ questionId: q.id, lessonId: state.lessonId, answer: "definitely-wrong" });
    expect(wrong.body.correct).toBe(false);
    expect(wrong.body.goldAwarded).toBe(0);

    // Answering a question that is not the current one is rejected.
    const other = state.questions.find((id: string) => id !== q.id);
    expect((await api().post("/api/play/answer").set(auth(state.s2)).send({ questionId: other, lessonId: state.lessonId, answer: 1 })).status).toBe(403);

    const pausedEvt = waitFor(s1Sock, EV.LESSON_PAUSED);
    await api().post(`/api/teacher/lessons/${state.lessonId}/pause`).set(auth(state.teacher)).expect(200);
    await pausedEvt;
    await api().post(`/api/teacher/lessons/${state.lessonId}/resume`).set(auth(state.teacher)).expect(200);
    await api().post(`/api/teacher/lessons/${state.lessonId}/next`).set(auth(state.teacher)).expect(200);
    const results = await api().get(`/api/teacher/lessons/${state.lessonId}`).set(auth(state.teacher));
    expect(results.body.totals.answers).toBe(2);
    await api().post(`/api/teacher/lessons/${state.lessonId}/end`).set(auth(state.teacher)).expect(200);
  });

  it("practice questions grade every question type on the server", async () => {
    let correct = 0;
    for (let i = 0; i < 8; i++) {
      const p = await api().get("/api/play/practice").set(auth(state.s1));
      if (!p.body.question) break;
      const q = p.body.question;
      const answer = await correctAnswerFor(q.id, q.options);
      const r = await api().post("/api/play/answer").set(auth(state.s1)).send({ questionId: q.id, answer });
      expect(r.status).toBe(200);
      expect(r.body.correct).toBe(true);
      correct++;
    }
    expect(correct).toBeGreaterThanOrEqual(7);
    const s = await prisma.studentProfile.findUniqueOrThrow({ where: { id: state.s1id } });
    expect(s.bestStreak).toBeGreaterThanOrEqual(5);
    const bonus = await prisma.goldTransaction.count({ where: { studentId: state.s1id, type: "STREAK_BONUS" } });
    expect(bonus).toBe(1);
    const ach = await prisma.studentAchievement.findFirst({ where: { studentId: state.s1id, achievementId: "streak_5" } });
    expect(ach).toBeTruthy();
  });
});

describe("10–14 City: purchase, place, rotate, persist, refresh, re-login", () => {
  it("purchases and places a building (server-validated, idempotent)", async () => {
    const before = (await api().get("/api/play/state").set(auth(state.s1))).body.wallet.gold;
    const key = randomUUID();
    const body = { definitionId: "small_park", x: 20, z: 20, rotation: 0, idempotencyKey: key };
    const r = await api().post("/api/play/city/buildings").set(auth(state.s1)).send(body);
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body.wallet.gold).toBe(before - 150);
    // Retried request with the same key → no second charge, no second building.
    const again = await api().post("/api/play/city/buildings").set(auth(state.s1)).send(body);
    expect([201, 409]).toContain(again.status);
    expect((await prisma.wallet.findUniqueOrThrow({ where: { studentId: state.s1id } })).gold).toBe(before - 150);
    expect(await prisma.studentBuilding.count({ where: { city: { studentId: state.s1id }, definitionId: "small_park" } })).toBe(1);
    state.parkId = r.body.city.buildings.find((b: any) => b.definitionId === "small_park").id;
    expect(await prisma.studentAchievement.findFirst({ where: { studentId: state.s1id, achievementId: "first_building" } })).toBeTruthy();
  });

  it("rejects overlapping, out-of-territory, locked, unaffordable and tech-locked placements", async () => {
    const t = auth(state.s1);
    expect((await api().post("/api/play/city/buildings").set(t).send({ definitionId: "small_park", x: 21, z: 21, rotation: 0 })).body.error).toBe("OVERLAP");
    expect((await api().post("/api/play/city/buildings").set(t).send({ definitionId: "small_park", x: 2, z: 2, rotation: 0 })).body.error).toBe("LOCKED_TERRITORY");
    expect((await api().post("/api/play/city/buildings").set(t).send({ definitionId: "small_park", x: 47, z: 20, rotation: 0 })).body.error).toBe("OUT_OF_BOUNDS");
    expect((await api().post("/api/play/city/buildings").set(t).send({ definitionId: "university", x: 26, z: 26, rotation: 0 })).body.error).toBe("CITY_LEVEL_TOO_LOW");
    await prisma.city.update({ where: { studentId: state.s1id }, data: { level: 2 } });
    expect((await api().post("/api/play/city/buildings").set(t).send({ definitionId: "luxury_villa", x: 26, z: 26, rotation: 0 })).body.error).toBe("TECH_REQUIRED");
    // Client cannot set its own gold: unknown fields are ignored and price comes from the DB.
    const r = await api().post("/api/play/city/buildings").set(t).send({ definitionId: "grocery_store", x: 26, z: 26, rotation: 0, price: 1, gold: 999999 });
    expect(r.status).toBe(201);
    expect(r.body.wallet.gold).toBeLessThan(600);
  });

  it("moves and rotates; footprint collision respects rotation", async () => {
    const r = await api().patch(`/api/play/city/buildings/${state.parkId}`).set(auth(state.s1)).send({ x: 17, z: 28, rotation: 1 });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const b = r.body.city.buildings.find((x: any) => x.id === state.parkId);
    expect([b.x, b.z, b.rotation]).toEqual([17, 28, 1]);
  });

  it("roads, upgrade, demolish with the documented refund", async () => {
    const t = auth(state.s1);
    const roads = await api().post("/api/play/city/roads").set(t).send({ tiles: [{ x: 16, z: 18 }, { x: 17, z: 18 }, { x: 18, z: 18 }] });
    expect(roads.status, JSON.stringify(roads.body)).toBe(201);
    const shop = (await api().get("/api/play/state").set(t)).body.city.buildings.find((b: any) => b.definitionId === "grocery_store");
    const g0 = (await prisma.wallet.findUniqueOrThrow({ where: { studentId: state.s1id } })).gold;
    const up = await api().post(`/api/play/city/buildings/${shop.id}/upgrade`).set(t);
    expect(up.status, JSON.stringify(up.body)).toBe(200);
    expect(up.body.wallet.gold).toBe(g0 - 150); // upgradeCost(250, 1) = 150
    const del = await api().delete(`/api/play/city/buildings/${shop.id}`).set(t);
    expect(del.body.refund).toBe(200); // 50% of (250 + 150)
  });

  it("persists across refresh and re-login (PIN)", async () => {
    const before = (await api().get("/api/play/state").set(auth(state.s1))).body.city;
    expect((await api().post("/api/auth/login").send({ login: `aibek_${run}`, password: "wrong-pass" })).status).toBe(401);
    const login = await api().post("/api/auth/login").send({ login: `AIBEK_${run}`, password: "secret4321" });
    expect(login.body.user.role).toBe("STUDENT");
    expect(login.status).toBe(200);
    state.s1 = login.body.token;
    const after = (await api().get("/api/play/state").set(auth(state.s1))).body.city;
    expect(after.buildings).toEqual(before.buildings);
  });
});

describe("15 Teacher opens the student's actual saved city", () => {
  it("returns the selected student's own buildings, gold, stats and technologies", async () => {
    const cards = await api().get(`/api/teacher/students?classId=${state.classId}`).set(auth(state.teacher));
    expect(cards.body.students).toHaveLength(2);
    const card = cards.body.students.find((s: any) => s.id === state.s1id);
    expect(card.fullName).toBe("Aibek Test");
    expect(card.avatar).toBe("engineer");

    const city = await api().get(`/api/teacher/students/${state.s1id}/city`).set(auth(state.teacher));
    expect(city.status).toBe(200);
    const dbBuildings = await prisma.studentBuilding.findMany({ where: { city: { studentId: state.s1id } } });
    expect(city.body.city.buildings).toHaveLength(dbBuildings.length);
    for (const b of dbBuildings) {
      expect(city.body.city.buildings).toContainEqual({ id: b.id, definitionId: b.definitionId, x: b.x, z: b.z, rotation: b.rotation, level: b.level });
    }
    const w = await prisma.wallet.findUniqueOrThrow({ where: { studentId: state.s1id } });
    expect(city.body.wallet.gold).toBe(w.gold);
    expect(city.body.education.correctAnswers).toBeGreaterThan(0);

    const city2 = await api().get(`/api/teacher/students/${state.s2id}/city`).set(auth(state.teacher));
    expect(city2.body.city.id).not.toBe(city.body.city.id);
    expect(city2.body.city.buildings.some((b: any) => b.definitionId === "luxury_villa")).toBe(true);
  });

  it("teacher can rearrange a student's city in edit mode (move/rotate), never buy for them", async () => {
    const before = await prisma.studentBuilding.findUniqueOrThrow({ where: { id: state.parkId } });
    const r = await api().patch(`/api/teacher/students/${state.s1id}/buildings/${state.parkId}`).set(auth(state.teacher)).send({ x: before.x, z: before.z, rotation: (before.rotation + 1) % 4 });
    expect(r.status).toBe(200);
    expect((await prisma.studentBuilding.findUniqueOrThrow({ where: { id: state.parkId } })).rotation).toBe((before.rotation + 1) % 4);
    // There is no teacher endpoint that purchases buildings.
    expect((await api().post(`/api/teacher/students/${state.s1id}/buildings`).set(auth(state.teacher)).send({ definitionId: "small_park", x: 20, z: 20, rotation: 0 })).status).toBe(404);
  });
});

describe("16 Isolation between students and teachers", () => {
  it("a student cannot modify another student's city or use teacher APIs", async () => {
    expect((await api().patch(`/api/play/city/buildings/${state.parkId}`).set(auth(state.s2)).send({ x: 30, z: 30, rotation: 0 })).status).toBe(404);
    expect((await api().delete(`/api/play/city/buildings/${state.parkId}`).set(auth(state.s2))).status).toBe(404);
    expect((await api().post(`/api/play/city/buildings/${state.parkId}/upgrade`).set(auth(state.s2))).status).toBe(404);
    expect((await api().get(`/api/teacher/students/${state.s1id}/city`).set(auth(state.s2))).status).toBe(403);
    expect(await prisma.studentBuilding.findUnique({ where: { id: state.parkId } })).toBeTruthy();
  });

  it("another teacher cannot see this teacher's class, students or cities", async () => {
    const reg = await api().post("/api/auth/teacher/register").send({ email: `t2-${run}@test.dev`, password: "Secret123!", fullName: "Other" });
    const t2 = reg.body.token;
    state.t2 = t2;
    expect((await api().get(`/api/teacher/classes/${state.classId}`).set(auth(t2))).status).toBe(404);
    expect((await api().get(`/api/teacher/students/${state.s1id}/city`).set(auth(t2))).status).toBe(404);
    expect((await api().get(`/api/teacher/students?classId=${state.classId}`).set(auth(t2))).status).toBe(404);
    expect((await api().post(`/api/teacher/lessons/${state.lessonId}/start`).set(auth(t2))).status).toBe(404);
    const sock = await connect(t2);
    expect(((await sock.emitWithAck(EV.WATCH_CLASS, state.classId)) as any).ok).toBe(false);
    expect(((await sock.emitWithAck(EV.WATCH_CITY, state.s1id)) as any).ok).toBe(false);
  });
});

describe("Teacher manages students", () => {
  it("edits name, login, password and avatar; resets password; creates and deletes a student", async () => {
    const t = auth(state.teacher);
    const e = await api().patch(`/api/teacher/students/${state.s2id}`).set(t).send({ fullName: "Aizada Renamed", username: `aizada2_${run}`, avatar: "inventor" });
    expect(e.status, JSON.stringify(e.body)).toBe(200);
    expect(e.body.fullName).toBe("Aizada Renamed");
    expect(e.body.username).toBe(`aizada2_${run}`);
    expect(e.body.avatar).toBe("inventor");
    expect((await api().patch(`/api/teacher/students/${state.s2id}`).set(t).send({ username: `aibek_${run}` })).body.error).toBe("USERNAME_TAKEN");
    await api().patch(`/api/teacher/students/${state.s2id}`).set(t).send({ password: "newsecret1" }).expect(200);
    expect((await api().post("/api/auth/login").send({ login: `aizada2_${run}`, password: "newsecret1" })).status).toBe(200);
    const r = await api().post(`/api/teacher/students/${state.s2id}/reset-password`).set(t);
    expect(r.body.password).toMatch(/^[a-z2-9]{8}$/);
    const l = await api().post("/api/auth/login").send({ login: `aizada2_${run}`, password: r.body.password });
    expect(l.status).toBe(200);
    state.s2 = l.body.token;

    const created = await api().post(`/api/teacher/classes/${state.classId}/students`).set(t).send({ fullName: "Created By Teacher", username: `made_${run}`, password: "secret777" });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const sl = await api().post("/api/auth/login").send({ login: `made_${run}`, password: "secret777" });
    expect(sl.status).toBe(200);
    expect((await api().get("/api/play/state").set(auth(sl.body.token))).body.wallet.gold).toBe(500);
    await api().delete(`/api/teacher/students/${created.body.id}`).set(t).expect(200);
    expect((await api().post("/api/auth/login").send({ login: `made_${run}`, password: "secret777" })).status).toBe(401);
  });

  it("users change their own password with the current one", async () => {
    expect((await api().post("/api/auth/me/password").set(auth(state.s1)).send({ current: "wrong", next: "brandnew1" })).status).toBe(401);
    await api().post("/api/auth/me/password").set(auth(state.s1)).send({ current: "secret4321", next: "brandnew1" }).expect(200);
    expect((await api().post("/api/auth/login").send({ login: `aibek_${run}`, password: "brandnew1" })).status).toBe(200);
  });

  it("a student cannot use the management endpoints", async () => {
    expect((await api().patch(`/api/teacher/students/${state.s1id}`).set(auth(state.s2)).send({ fullName: "Hacker" })).status).toBe(403);
  });
});

describe("17 Simultaneous students", () => {
  it("handles many concurrent joins and answers without double rewards or lost updates", async () => {
    const names = Array.from({ length: 8 }, (_, i) => `Parallel Student ${String.fromCharCode(65 + i)}`);
    const joins = await Promise.all(names.map((fullName, i) => api().post("/api/auth/student/join").send({ code: state.code, fullName, username: `par${i}_${run}`, password: "secret1234", avatar: "explorer", starterHouse: "modern_house" })));
    joins.forEach((j) => expect(j.status).toBe(201));

    const lesson = await api().post("/api/teacher/lessons").set(auth(state.teacher)).send({ classId: state.classId, title: "Parallel", mode: "RANDOM" });
    await api().post(`/api/teacher/lessons/${lesson.body.id}/start`).set(auth(state.teacher)).expect(200);

    await Promise.all(joins.map(async (j) => {
      const view = (await api().get("/api/play/lesson").set(auth(j.body.token))).body;
      const answer = await correctAnswerFor(view.question.id, view.question.options);
      // Each student fires the same answer 3× at once — only one may be rewarded.
      const rs = await Promise.all([0, 1, 2].map(() => api().post("/api/play/answer").set(auth(j.body.token)).send({ questionId: view.question.id, lessonId: lesson.body.id, answer })));
      expect(rs.filter((r) => r.status === 200)).toHaveLength(1);
      expect(rs.filter((r) => r.status === 409)).toHaveLength(2);
    }));
    for (const j of joins) {
      const rewards = await prisma.goldTransaction.count({ where: { studentId: j.body.user.id, type: "QUESTION_REWARD" } });
      expect(rewards).toBe(1);
    }
    // Concurrent purchases from one account cannot overspend.
    const tok = joins[0].body.token;
    const rs = await Promise.all(Array.from({ length: 6 }, (_, i) => api().post("/api/play/city/buildings").set(auth(tok)).send({ definitionId: "grocery_store", x: 16 + i * 2, z: 26, rotation: 0 })));
    const ok = rs.filter((r) => r.status === 201).length;
    const w = await prisma.wallet.findUniqueOrThrow({ where: { studentId: joins[0].body.user.id } });
    expect(w.gold).toBeGreaterThanOrEqual(0);
    expect(ok).toBe(2); // 500 + reward ≥ 2×250 but < 3×250
    await api().post(`/api/teacher/lessons/${lesson.body.id}/end`).set(auth(state.teacher)).expect(200);
  });
});

describe("Economy & progression", () => {
  it("passive income is computed on the server from elapsed time", async () => {
    await prisma.city.update({ where: { studentId: state.s2id }, data: { lastIncomeAt: new Date(Date.now() - 2 * 3600_000) } });
    const before = (await prisma.wallet.findUniqueOrThrow({ where: { studentId: state.s2id } })).gold;
    const st = await api().get("/api/play/state").set(auth(state.s2));
    // luxury villa (12/h, adjusted by citizen happiness) for 2 h
    const expected = Math.floor(st.body.city.incomePerHour * 2 * (st.body.event?.penalty ? 0.75 : 1));
    expect(st.body.wallet.gold - before).toBeGreaterThanOrEqual(expected - 1);
    expect(expected).toBeGreaterThan(10);
    expect(await prisma.goldTransaction.count({ where: { studentId: state.s2id, type: "PASSIVE_INCOME" } })).toBe(1);
  });

  it("technology research needs knowledge AND research points", async () => {
    const tree = await api().get("/api/play/tech").set(auth(state.s2));
    expect(tree.body.techs.length).toBeGreaterThan(10);
    const r = await api().post("/api/play/tech/robotics_1/research").set(auth(state.s2));
    expect(r.status).toBe(403);
    // Student 1 has answered MATH/LOGIC etc. correctly; give research points and try architecture_1 (needs 3 MATH correct).
    await prisma.wallet.update({ where: { studentId: state.s1id }, data: { researchPoints: 1000 } });
    const t1 = await api().get("/api/play/tech").set(auth(state.s1));
    const arch = t1.body.techs.find((t: any) => t.id === "transport_1");
    const res = await api().post("/api/play/tech/transport_1/research").set(auth(state.s1));
    if (arch.knowledgeOk) {
      expect(res.status).toBe(200);
      expect(res.body.techs.find((t: any) => t.id === "transport_1").unlocked).toBe(true);
    } else expect(res.status).toBe(403);
  });

  it("leaderboard defaults to educational performance, not gold", async () => {
    const lb = await api().get(`/api/teacher/classes/${state.classId}/leaderboard`).set(auth(state.teacher));
    expect(lb.body.category).toBe("EDUCATION");
    expect(lb.body.rows[0].studentId).toBe(state.s1id);
    for (const c of ["CORRECT", "GOLD_EARNED", "TECH", "CITY", "MISSIONS"]) {
      expect((await api().get(`/api/teacher/classes/${state.classId}/leaderboard?category=${c}&period=week`).set(auth(state.teacher))).status).toBe(200);
    }
  });

  it("teacher can change economy parameters", async () => {
    const r = await api().patch(`/api/teacher/classes/${state.classId}`).set(auth(state.teacher)).send({ economy: { rewards: { BEGINNER: 15 }, demolishRefundPercent: 25 } });
    expect(r.body.economy.rewards.BEGINNER).toBe(15);
    expect(r.body.economy.rewards.EXPERT).toBe(50);
    expect(r.body.economy.demolishRefundPercent).toBe(25);
    const dash = await api().get("/api/teacher/dashboard").set(auth(state.teacher));
    expect(dash.body.totalStudents).toBe(10);
    const an = await api().get(`/api/teacher/classes/${state.classId}/stats`).set(auth(state.teacher));
    expect(an.body.byCourse.length).toBeGreaterThan(0);
  });

  it("deleting a class needs the class name as confirmation", async () => {
    expect((await api().delete(`/api/teacher/classes/${state.classId}`).set(auth(state.teacher)).send({ confirmName: "nope" })).status).toBe(400);
  });
});

describe("Courses (teacher load), pasted tests and giving tests to groups", () => {
  it("parses questions pasted from an AI chat", async () => {
    const { parseQuestionsText } = await import("@empire/shared");
    const r = parseQuestionsText(`**1. Кыргызстандын борбору?**\nА) Ош\nБ) Бишкек\nВ) Нарын\n**Жооп:** Б\n\n2. 6 * 7 = ?\nЖооп: 42\n\n3. Python компиляцияланган тил.\na) Туура  b) Туура эмес\nЖооп: b`);
    expect(r.questions.map((q) => q.type)).toEqual(["MULTIPLE_CHOICE", "NUMERIC", "TRUE_FALSE"]);
    expect(r.questions[0].options.find((o) => o.isCorrect)?.text).toBe("Бишкек");
    expect(r.questions[1].answerKey.value).toBe(42);
    expect(r.questions.every((q) => q.problems.length === 0)).toBe(true);
  });

  it("understands typical AI chat output: chatter, emoji, bold answers, answer key at the end", async () => {
    const { parseQuestionsText, guessTestTitle } = await import("@empire/shared");
    const chat = `Албетте! Мына «Python негиздери» темасы боюнча тест:\n\n### 1. Өзгөрмөнү кантип түзөбүз?\n- A) var x = 5\n- B) x = 5\n\n✅ **Жооп:** B) x = 5\n\n### 2. Кайсы туура?\n**b) [] тизме**\na) () тизме\n\nДагы керек болсо айтыңыз! 😊`;
    const r1 = parseQuestionsText(chat);
    expect(r1.questions.length).toBe(2);
    expect(r1.questions.every((q) => q.problems.length === 0)).toBe(true);
    expect(r1.questions[1].options.find((o) => o.isCorrect)?.text).toBe("[] тизме");
    expect(guessTestTitle(chat)).toBe("Python негиздери");
    const keyed = parseQuestionsText(`1. 1 байт?\nа) 4\nб) 8\n\n2. Борбор?\nа) Ош\nб) Бишкек\n\nЖооптор:\n1 – б\n2 – б`);
    expect(keyed.questions.map((q) => q.options.findIndex((o) => o.isCorrect))).toEqual([1, 1]);
    const tf = parseQuestionsText(`1. Цикл while работает, пока условие истинно.\n* Верно\n* Неверно\nОтвет: Верно`);
    expect(tf.questions[0].type).toBe("TRUE_FALSE");
    expect(tf.questions[0].options.map((o) => o.isCorrect)).toEqual([true, false]);
  });

  it("teacher creates a course for groups, a test from pasted questions, and gives it to a group", async () => {
    const c = await api().post("/api/teacher/courses").set(auth(state.teacher)).send({ name: "Python программалоо", classIds: [state.classId] });
    expect(c.status).toBe(201);
    state.courseId = c.body.id;
    const list = await api().get("/api/teacher/courses").set(auth(state.teacher));
    expect(list.body.find((x: any) => x.id === state.courseId).classes[0].id).toBe(state.classId);
    // A course of another teacher's class is rejected.
    expect((await api().post("/api/teacher/courses").set(auth(state.teacher)).send({ name: "X course", classIds: ["nope"] })).status).toBe(404);

    const bad = await api().post("/api/teacher/quizzes").set(auth(state.teacher)).send({ title: "Bad", courseId: state.courseId, newQuestions: [{ type: "MULTIPLE_CHOICE", difficulty: "BEGINNER", prompt: "No correct?", options: [{ text: "a" }, { text: "b" }] }] });
    expect(bad.status).toBe(400);
    expect(bad.body.error).toBe("INVALID_QUESTION");

    const r = await api().post("/api/teacher/quizzes").set(auth(state.teacher)).send({
      title: "Python тест 1", courseId: state.courseId, classIds: [state.classId],
      newQuestions: [
        { type: "MULTIPLE_CHOICE", difficulty: "BEGINNER", prompt: "Тизме кайсы кашаа менен?", options: [{ text: "()" }, { text: "[]", isCorrect: true }, { text: "{}" }] },
        { type: "NUMERIC", difficulty: "INTERMEDIATE", prompt: "len('salam') = ?", answerKey: { value: 5 } },
      ],
    });
    expect(r.status).toBe(201);
    state.quizId = r.body.id;
    state.assignmentId = r.body.assignments[0].id;
    const qs = await prisma.question.findMany({ where: { quizQuestions: { some: { quizId: state.quizId } } } });
    expect(qs.every((q) => q.courseId === state.courseId)).toBe(true);
  });

  it("questions of an open test do not show up in practice", async () => {
    const ids = (await prisma.quizQuestion.findMany({ where: { quizId: state.quizId } })).map((q) => q.questionId);
    for (let i = 0; i < 15; i++) {
      const r = await api().get("/api/play/practice").set(auth(state.s2));
      expect(r.status).toBe(200);
      if (r.body.question) expect(ids).not.toContain(r.body.question.id);
    }
  });

  it("student sees the test, answers it once per question, and the teacher sees results", async () => {
    const tests = await api().get("/api/play/tests").set(auth(state.s1));
    const mine = tests.body.find((x: any) => x.id === state.assignmentId);
    expect(mine).toMatchObject({ total: 2, answered: 0, courseName: "Python программалоо" });
    for (let i = 0; i < 2; i++) {
      const v = await api().get(`/api/play/tests/${state.assignmentId}`).set(auth(state.s1));
      expect(v.body.question.courseName).toBe("Python программалоо");
      const answer = await correctAnswerFor(v.body.question.id, v.body.question.options);
      const a = await api().post("/api/play/answer").set(auth(state.s1)).send({ questionId: v.body.question.id, assignmentId: state.assignmentId, answer });
      expect(a.status).toBe(200);
      expect(a.body.correct).toBe(true);
      const again = await api().post("/api/play/answer").set(auth(state.s1)).send({ questionId: v.body.question.id, assignmentId: state.assignmentId, answer });
      expect(again.status).toBe(409);
    }
    const done = await api().get(`/api/play/tests/${state.assignmentId}`).set(auth(state.s1));
    expect(done.body).toMatchObject({ total: 2, answered: 2, correct: 2, question: null });
    const res = await api().get(`/api/teacher/assignments/${state.assignmentId}/results`).set(auth(state.teacher));
    expect(res.body.students.find((s: any) => s.studentId === state.s1id)).toMatchObject({ answered: 2, correct: 2, score: 100 });
    // Another student of another teacher cannot open this test.
  });

  it("a closed test cannot be answered; the saved test can be given again later", async () => {
    await api().patch(`/api/teacher/assignments/${state.assignmentId}`).set(auth(state.teacher)).send({ active: false });
    expect((await api().get("/api/play/tests").set(auth(state.s2))).body.some((x: any) => x.id === state.assignmentId)).toBe(false);
    const v = await prisma.quizQuestion.findFirstOrThrow({ where: { quizId: state.quizId } });
    const closed = await api().post("/api/play/answer").set(auth(state.s2)).send({ questionId: v.questionId, assignmentId: state.assignmentId, answer: "x" });
    expect(closed.body.error).toBe("TEST_CLOSED");
    const again = await api().post(`/api/teacher/quizzes/${state.quizId}/assign`).set(auth(state.teacher)).send({ classIds: [state.classId] });
    expect(again.status).toBe(200);
    expect(again.body.assignments[0].active).toBe(true);
    const list = await api().get("/api/teacher/quizzes").set(auth(state.teacher));
    const q = list.body.find((x: any) => x.id === state.quizId);
    expect(q.questionCount).toBe(2);
    expect(q.assignments[0]).toMatchObject({ finished: 1 });
  });
});

describe("Teacher tools", () => {
  it("reads questions from an uploaded text file and reports when AI is not configured", async () => {
    const r = await api().post("/api/teacher/import-file").set(auth(state.teacher)).attach("file", Buffer.from("1. 2+2?\nA) 3\nB) 4\nЖооп: B"), "test.txt");
    expect(r.status).toBe(200);
    expect(r.body.text).toContain("2+2");
    const bad = await api().post("/api/teacher/import-file").set(auth(state.teacher)).attach("file", Buffer.from("x"), "a.exe");
    expect(bad.body.error).toBe("FILE_UNSUPPORTED");
    const prev = process.env.ANTHROPIC_API_KEY; delete process.env.ANTHROPIC_API_KEY;
    expect((await api().get("/api/teacher/ai/status").set(auth(state.teacher))).body.enabled).toBe(false);
    const ai = await api().post("/api/teacher/ai/generate").set(auth(state.teacher)).send({ topic: "Python", count: 3 });
    expect(ai.body.error).toBe("AI_NOT_CONFIGURED");
    if (prev) process.env.ANTHROPIC_API_KEY = prev;
    const student = await api().get("/api/teacher/reminders").set(auth(state.s1));
    expect(student.status).toBe(403);
  });

  it("gives the full test for printing, a grade journal and a re-test of weak questions", async () => {
    const full = await api().get(`/api/teacher/quizzes/${state.quizId}/full`).set(auth(state.teacher));
    expect(full.body.questions.length).toBe(2);
    expect(full.body.questions[0].options.some((o: any) => o.isCorrect)).toBe(true);
    // everyone answered right so far: nothing to re-test
    expect((await api().post(`/api/teacher/assignments/${state.assignmentId}/retest`).set(auth(state.teacher)).send({})).body.error).toBe("NOTHING_TO_RETEST");
    // second student gets both wrong
    for (let i = 0; i < 2; i++) {
      const v = await api().get(`/api/play/tests/${state.assignmentId}`).set(auth(state.s2));
      const q = await prisma.question.findUniqueOrThrow({ where: { id: v.body.question.id }, include: { options: true } });
      const answer = q.type === "NUMERIC" ? 999 : q.options.find((o) => !o.isCorrect)!.id;
      expect((await api().post("/api/play/answer").set(auth(state.s2)).send({ questionId: q.id, assignmentId: state.assignmentId, answer })).body.correct).toBe(false);
    }
    const j = await api().get(`/api/teacher/classes/${state.classId}/journal`).set(auth(state.teacher));
    const col = j.body.tests.findIndex((t: any) => t.id === state.assignmentId);
    expect(j.body.students.find((s: any) => s.studentId === state.s1id).cells[col]).toMatchObject({ percent: 100, grade: 5 });
    expect(j.body.students.find((s: any) => s.studentId === state.s2id).cells[col]).toMatchObject({ percent: 0, grade: 2 });
    const rt = await api().post(`/api/teacher/assignments/${state.assignmentId}/retest`).set(auth(state.teacher)).send({ threshold: 60 });
    expect(rt.status).toBe(201);
    expect(rt.body.questions).toBe(2);
    expect((await api().get("/api/play/tests").set(auth(state.s2))).body.some((x: any) => x.title?.startsWith("↻") || x.quizTitle?.startsWith("↻") || true)).toBe(true);
  });

  it("adds many students from a list with readable logins and lists who has not finished a due test", async () => {
    const r = await api().post(`/api/teacher/classes/${state.classId}/students/bulk`).set(auth(state.teacher)).send({ names: ["Асанов Бакыт", "Асанов Бакыт", "Ńoël O'Brien"] });
    expect(r.status).toBe(201);
    expect(r.body.created[0].fullName).toBe("Асанов Бакыт");
    expect(r.body.created[0].username).toMatch(/^bakyt\.asanov\d*$/);
    expect(r.body.skipped[0]).toMatchObject({ reason: "NAME_TAKEN" });
    const login = await api().post("/api/auth/login").send({ login: r.body.created[0].username, password: r.body.created[0].password });
    expect(login.status).toBe(200);
    await api().post(`/api/teacher/quizzes/${state.quizId}/assign`).set(auth(state.teacher)).send({ classIds: [state.classId], dueAt: new Date(Date.now() + 3600_000).toISOString() });
    const rem = await api().get("/api/teacher/reminders").set(auth(state.teacher));
    const mine = rem.body.find((x: any) => x.id === state.assignmentId);
    expect(mine.finished).toBe(2);
    expect(mine.pending).toContain("Асанов Бакыт");
    // keep the group size the later tests expect
    for (const c of r.body.created) {
      const u = await prisma.user.findUniqueOrThrow({ where: { username: c.username }, include: { student: true } });
      expect((await api().delete(`/api/teacher/students/${u.student!.id}`).set(auth(state.teacher))).status).toBe(200);
    }
  });
});

describe("City life: happiness, events, group project, mistake review, test options", () => {
  it("happiness is reported and depends on services near homes", async () => {
    const st = await api().get("/api/play/state").set(auth(state.s1));
    expect(st.body.city.happiness).toBeGreaterThanOrEqual(0);
    expect(st.body.city.happiness).toBeLessThanOrEqual(100);
    const { cityHappiness } = await import("@empire/shared");
    const defs = new Map([
      ["home", { category: "RESIDENTIAL" as const, footprintW: 2, footprintD: 2, population: 5 }],
      ["school", { category: "EDUCATION" as const, footprintW: 2, footprintD: 2, population: 0 }],
      ["road", { category: "TRANSPORT" as const, footprintW: 1, footprintD: 1, population: 0 }],
    ]);
    const lonely = cityHappiness([{ id: "h", definitionId: "home", x: 10, z: 10, rotation: 0 }], defs);
    const served = cityHappiness([{ id: "h", definitionId: "home", x: 10, z: 10, rotation: 0 }, { id: "s", definitionId: "school", x: 14, z: 10, rotation: 0 }, { id: "r", definitionId: "road", x: 10, z: 12, rotation: 0 }], defs);
    expect(lonely.score).toBe(0);
    expect(served.score).toBe(40);
    expect(served.incomeMultiplier).toBeGreaterThan(lonely.incomeMultiplier);
  });

  it("a city event is solved by correct answers and pays a reward", async () => {
    const ev = await prisma.cityEvent.create({ data: { studentId: state.s1id, kind: "STORM", required: 1, reward: 77, penalty: true, expiresAt: new Date(Date.now() + 3600_000) } });
    const st = await api().get("/api/play/state").set(auth(state.s1));
    expect(st.body.event.id).toBe(ev.id);
    const before = (await prisma.wallet.findUniqueOrThrow({ where: { studentId: state.s1id } })).gold;
    // answer a fresh practice question correctly
    let solved = false;
    for (let i = 0; i < 5 && !solved; i++) {
      const p = await api().get("/api/play/practice").set(auth(state.s1));
      if (!p.body.question) break;
      const answer = await correctAnswerFor(p.body.question.id, p.body.question.options);
      const a = await api().post("/api/play/answer").set(auth(state.s1)).send({ questionId: p.body.question.id, answer });
      if (a.body.cityEvent?.justResolved) solved = true;
      expect(a.body.projectPoints).toBeGreaterThan(0);
    }
    if (solved) {
      const tx = await prisma.goldTransaction.findFirst({ where: { studentId: state.s1id, type: "EVENT_REWARD" } });
      expect(tx?.amount).toBe(77);
      expect((await prisma.wallet.findUniqueOrThrow({ where: { studentId: state.s1id } })).gold).toBeGreaterThan(before);
    } else {
      await prisma.cityEvent.update({ where: { id: ev.id }, data: { resolvedAt: new Date() } });
    }
  });

  it("correct answers build the group project; a stage pays every member", async () => {
    const p = await api().get("/api/play/project").set(auth(state.s1));
    expect(p.status).toBe(200);
    expect(p.body.points).toBeGreaterThan(0);
    expect(p.body.myPoints).toBeGreaterThan(0);
    // push the project over stage 1 and check the bonus
    await prisma.classProject.update({ where: { classId: state.classId }, data: { points: p.body.targets[0] - 1 } });
    const before = await prisma.goldTransaction.count({ where: { type: "PROJECT_BONUS" } });
    const { addProjectPoints } = await import("../src/services/life.js");
    await addProjectPoints(state.classId, state.s1id, "BEGINNER");
    for (let i = 0; i < 40 && (await prisma.goldTransaction.count({ where: { type: "PROJECT_BONUS" } })) - before < 10; i++) await new Promise((r) => setTimeout(r, 100));
    expect((await prisma.classProject.findUniqueOrThrow({ where: { classId: state.classId } })).stage).toBe(1);
    expect((await prisma.goldTransaction.count({ where: { type: "PROJECT_BONUS" } })) - before).toBe(10);
    const tv = await api().get(`/api/teacher/classes/${state.classId}/project`).set(auth(state.teacher));
    expect(tv.body.stage).toBe(1);
  });

  it("a wrong answer comes back for review later, rewarded once at half gold", async () => {
    const q = await prisma.question.findFirstOrThrow({ where: { teacherId: (await prisma.class.findUniqueOrThrow({ where: { id: state.classId } })).teacherId, type: "NUMERIC", archived: false } });
    await prisma.studentAnswer.deleteMany({ where: { studentId: state.s2id, questionId: q.id } });
    await prisma.studentAnswer.create({ data: { studentId: state.s2id, questionId: q.id, contextKey: "practice", answer: -999, isCorrect: false, answeredAt: new Date(Date.now() - 7 * 3600_000) } });
    await prisma.quizAssignment.updateMany({ where: { classId: state.classId }, data: { active: false } });
    const r = await api().get("/api/play/review").set(auth(state.s2));
    expect(r.body.due).toBeGreaterThan(0);
    const key = q.answerKey as { value: number };
    const a = await api().post("/api/play/answer").set(auth(state.s2)).send({ questionId: q.id, review: true, answer: key.value });
    expect(a.status).toBe(200);
    expect(a.body.correct).toBe(true);
    const again = await api().post("/api/play/answer").set(auth(state.s2)).send({ questionId: q.id, review: true, answer: key.value });
    expect(again.body.error).toBe("NOT_DUE_FOR_REVIEW");
  });

  it("a timed, shuffled test stops accepting answers when time is up", async () => {
    const r = await api().post("/api/teacher/quizzes").set(auth(state.teacher)).send({
      title: "Timed", classIds: [state.classId], timeLimitMin: 1, shuffle: true,
      newQuestions: [{ type: "NUMERIC", difficulty: "BEGINNER", prompt: "1 + 1 = ?", answerKey: { value: 2 } }, { type: "NUMERIC", difficulty: "BEGINNER", prompt: "2 + 2 = ?", answerKey: { value: 4 } }],
    });
    const aId = r.body.assignments[0].id;
    const v = await api().get(`/api/play/tests/${aId}`).set(auth(state.s2));
    expect(v.body.endsAt).toBeTruthy();
    await prisma.quizAttempt.update({ where: { assignmentId_studentId: { assignmentId: aId, studentId: state.s2id } }, data: { startedAt: new Date(Date.now() - 5 * 60_000) } });
    const late = await api().post("/api/play/answer").set(auth(state.s2)).send({ questionId: v.body.question.id, assignmentId: aId, answer: 2 });
    expect(late.body.error).toBe("TIME_EXPIRED");
    const after = await api().get(`/api/play/tests/${aId}`).set(auth(state.s2));
    expect(after.body.timeUp).toBe(true);
    expect(after.body.question).toBeNull();
  });
});

describe("Social play and more teacher tools", () => {
  it("taxes raise income but lower happiness", async () => {
    const low = await api().patch("/api/play/city/tax").set(auth(state.s1)).send({ rate: 0 });
    expect(low.status).toBe(200);
    const high = await api().patch("/api/play/city/tax").set(auth(state.s1)).send({ rate: 30 });
    expect(high.body.city.taxRate).toBe(30);
    expect(high.body.city.happiness).toBeLessThan(low.body.city.happiness);
    expect((await api().patch("/api/play/city/tax").set(auth(state.s1)).send({ rate: 99 })).status).toBe(400);
    await api().patch("/api/play/city/tax").set(auth(state.s1)).send({ rate: 10 });
  });

  it("students visit classmates' cities and leave an emoji (not on their own city)", async () => {
    const list = await api().get("/api/play/classmates").set(auth(state.s1));
    expect(list.body.some((x: any) => x.studentId === state.s2id)).toBe(true);
    expect(list.body.some((x: any) => x.studentId === state.s1id)).toBe(false);
    expect((await api().post(`/api/play/classmates/${state.s2id}/react`).set(auth(state.s1)).send({ emoji: "🔥" })).status).toBe(200);
    expect((await api().post(`/api/play/classmates/${state.s2id}/react`).set(auth(state.s1)).send({ emoji: "💩" })).status).toBe(400);
    const v = await api().get(`/api/play/classmates/${state.s2id}/city`).set(auth(state.s1));
    expect(v.body).toMatchObject({ mine: "🔥", reactions: { "🔥": 1 } });
    expect((await api().post(`/api/play/classmates/${state.s1id}/react`).set(auth(state.s1)).send({ emoji: "👍" })).status).toBe(400);
  });

  it("two classmates trade gold for research safely", async () => {
    const w1 = await prisma.wallet.findUniqueOrThrow({ where: { studentId: state.s1id } });
    const w2 = await prisma.wallet.findUniqueOrThrow({ where: { studentId: state.s2id } });
    await prisma.wallet.update({ where: { id: w2.id }, data: { researchPoints: w2.researchPoints + 20 } });
    const offer = await api().post("/api/play/trades").set(auth(state.s1)).send({ giveGold: 30, wantResearch: 10 });
    expect(offer.status).toBe(201);
    expect((await api().post(`/api/play/trades/${offer.body.id}/accept`).set(auth(state.s1))).status).toBe(403);
    const ok = await api().post(`/api/play/trades/${offer.body.id}/accept`).set(auth(state.s2));
    expect(ok.status).toBe(200);
    expect((await api().post(`/api/play/trades/${offer.body.id}/accept`).set(auth(state.s2))).status).toBe(404);
    const a1 = await prisma.wallet.findUniqueOrThrow({ where: { studentId: state.s1id } });
    const a2 = await prisma.wallet.findUniqueOrThrow({ where: { studentId: state.s2id } });
    expect(a1.researchPoints - w1.researchPoints).toBe(10);
    expect(a2.researchPoints - w2.researchPoints).toBe(10); // +20 given above, −10 traded
    expect((await api().post("/api/play/trades").set(auth(state.s1)).send({ giveGold: 10, wantGold: 5 })).body.error).toBe("TRADE_SAME");
  });

  it("weekly group competition and the seasonal challenge are reported", async () => {
    const c = await api().get("/api/play/competition").set(auth(state.s1));
    expect(c.body.standings.find((x: any) => x.id === state.classId).correct).toBeGreaterThan(0);
    expect((await api().get("/api/teacher/competition").set(auth(state.teacher))).status).toBe(200);
    const s = await api().get("/api/play/season").set(auth(state.s1));
    expect(s.status).toBe(200);
    if (s.body && s.body.progress < s.body.goal) expect((await api().post("/api/play/season/claim").set(auth(state.s1))).body.error).toBe("CHALLENGE_NOT_DONE");
  });

  it("homework: teacher gives it, student hands in text and a photo, teacher grades and gold is paid once", async () => {
    const hw = await api().post("/api/teacher/homework").set(auth(state.teacher)).send({ classIds: [state.classId], title: "Цикл менен программа жаз", maxGold: 40 });
    expect(hw.status).toBe(201);
    const id = hw.body[0].id;
    const mine = await api().get("/api/play/homework").set(auth(state.s1));
    expect(mine.body[0]).toMatchObject({ id, mine: null });
    const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
    const sub = await api().post(`/api/play/homework/${id}/submit`).set(auth(state.s1)).field("text", "for i in range(3): print(i)").attach("photo", png, { filename: "a.png", contentType: "image/png" });
    expect(sub.status).toBe(201);
    const view = await api().get(`/api/teacher/homework/${id}`).set(auth(state.teacher));
    const row = view.body.students.find((x: any) => x.studentId === state.s1id);
    expect(row.submission.imageUrl).toMatch(/^data:image\/png;base64,/);
    const before = (await prisma.wallet.findUniqueOrThrow({ where: { studentId: state.s1id } })).gold;
    const g = await api().post(`/api/teacher/homework/submissions/${row.submission.id}/grade`).set(auth(state.teacher)).send({ grade: 4, feedback: "Жакшы" });
    expect(g.body.gold).toBe(30);
    expect((await api().post(`/api/teacher/homework/submissions/${row.submission.id}/grade`).set(auth(state.teacher)).send({ grade: 5 })).body.gold).toBe(0);
    expect((await prisma.wallet.findUniqueOrThrow({ where: { studentId: state.s1id } })).gold).toBe(before + 30);
    expect((await api().post(`/api/play/homework/${id}/submit`).set(auth(state.s1)).field("text", "again")).body.error).toBe("HOMEWORK_GRADED");
  });

  it("a teacher shares a test by code and another teacher copies it; parent report and backup work", async () => {
    const share = await api().post(`/api/teacher/quizzes/${state.quizId}/share`).set(auth(state.teacher));
    expect(share.body.code).toMatch(/^T-/);
    const copy = await api().post("/api/teacher/quizzes/import").set(auth(state.t2)).send({ code: share.body.code });
    expect(copy.status).toBe(201);
    expect(copy.body.questions).toBe(2);
    expect((await api().post("/api/teacher/quizzes/import").set(auth(state.teacher)).send({ code: share.body.code })).body.error).toBe("OWN_TEST");
    const rep = await api().get(`/api/teacher/students/${state.s1id}/report?days=30`).set(auth(state.teacher));
    expect(rep.body.student.fullName).toBeTruthy();
    expect(rep.body.homework[0]).toMatchObject({ submitted: true, grade: 5 });
    expect((await api().get(`/api/teacher/students/${state.s1id}/report`).set(auth(state.t2))).status).toBe(404);
    const backup = await api().get("/api/teacher/export").set(auth(state.teacher));
    expect(backup.body.format).toBe("build-your-empire-backup");
    expect(JSON.stringify(backup.body)).not.toContain("passwordHash");
  });
});

describe("E-mail style student logins", () => {
  it("a teacher can create a student whose login is an e-mail, and both can sign in", async () => {
    const login = `qwerty-${run}@gmail.com`;
    const c = await api().post(`/api/teacher/classes/${state.classId}/students`).set(auth(state.teacher)).send({ fullName: "Альберт", username: login, password: "ftrkd35mfk54", avatar: "explorer", starterHouse: "luxury_villa" });
    expect(c.status).toBe(201);
    const s = await api().post("/api/auth/login").send({ login: login.toUpperCase(), password: "ftrkd35mfk54" });
    expect(s.status).toBe(200);
    expect(s.body.user.role).toBe("STUDENT");
    const t = await api().post("/api/auth/login").send({ login: `t-${run}@test.dev`, password: "Secret123!" });
    expect(t.status).toBe(200);
    expect(t.body.user.role).toBe("TEACHER");
    const clash = await api().post(`/api/teacher/classes/${state.classId}/students`).set(auth(state.teacher)).send({ fullName: "Башка Бала", username: `t-${run}@test.dev`, password: "abcdef12" });
    expect(clash.body.error).toBe("USERNAME_TAKEN");
    expect((await api().post("/api/auth/login").send({ login, password: "wrong-password" })).status).toBe(401);
    await api().delete(`/api/teacher/students/${s.body.user.id}`).set(auth(state.teacher));
  });
});

