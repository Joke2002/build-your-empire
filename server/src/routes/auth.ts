import { Router } from "express";
import { ipKeyGenerator, rateLimit } from "express-rate-limit";
import { z } from "zod";
import { AVATARS, EV, STARTER_HOUSE_IDS, mergeEconomy } from "@empire/shared";
import { hashSecret, normalizeName, requireAuth, signToken, verifySecret } from "../auth/auth.js";
import { isUniqueViolation, prisma, transaction } from "../db.js";
import { ah, badRequest, conflict, forbidden, HttpError, notFound, parse } from "../lib/http.js";
import { emitTo, rooms } from "../realtime.js";
import { createCityForStudent } from "../services/city.js";
import { studentCards } from "../services/notify.js";

export const authRouter = Router();

// Classrooms share one public IP, so the key includes the account being attacked, not only the IP.
const loginLimiter = rateLimit({
  windowMs: 15 * 60_000,
  limit: 12,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  keyGenerator: (req) => `${ipKeyGenerator(req.ip ?? "")}|${String(req.body?.login ?? "")}|${String(req.body?.email ?? "")}|${String(req.body?.code ?? "")}|${normalizeName(String(req.body?.fullName ?? ""))}`,
  message: { error: "TOO_MANY_ATTEMPTS" },
});
const joinLimiter = rateLimit({ windowMs: 60_000, limit: 60, standardHeaders: "draft-7", legacyHeaders: false, message: { error: "TOO_MANY_REQUESTS" } });

const email = z.string().trim().toLowerCase().email().max(200);
const password = z.string().min(8).max(200);
const fullName = z.string().trim().min(2).max(80).regex(/^[\p{L}\p{M}\s'.-]+$/u, "Name may only contain letters");
/** Student login: letters (any alphabet), digits, _ . - ; stored lower-case. */
export const usernameSchema = z.string().trim().min(3).max(60).regex(/^[\p{L}\p{N}_.@+-]+$/u, "Login may contain letters, digits, _ . - @ +").transform((u) => u.normalize("NFKC").toLocaleLowerCase());
export const studentPassword = z.string().min(6, "Password must be at least 6 characters").max(100);
const code = z.string().trim().toUpperCase().regex(/^[A-Z0-9]{6}$/);

// ───────────── Teacher ─────────────
authRouter.post("/teacher/register", loginLimiter, ah(async (req, res) => {
  const body = parse(z.object({ email, password, fullName: z.string().trim().min(2).max(80), language: z.enum(["ky", "ru", "en"]).default("ky") }), req.body);
  try {
    const user = await prisma.user.create({
      data: { role: "TEACHER", email: body.email, passwordHash: await hashSecret(body.password), teacher: { create: { fullName: body.fullName, language: body.language } } },
      include: { teacher: true },
    });
    res.status(201).json({ token: signToken({ sub: user.id, role: "TEACHER", pid: user.teacher!.id }), user: { role: "TEACHER", id: user.teacher!.id, fullName: user.teacher!.fullName, email: user.email, language: user.teacher!.language } });
  } catch (e) {
    if (isUniqueViolation(e)) throw conflict("EMAIL_TAKEN", "An account with this email already exists");
    throw e;
  }
}));

authRouter.post("/teacher/login", loginLimiter, ah(async (req, res) => {
  const body = parse(z.object({ email, password: z.string().min(1).max(200) }), req.body);
  const user = await prisma.user.findUnique({ where: { email: body.email }, include: { teacher: true } });
  // Same error for unknown email and wrong password (no account enumeration).
  if (!user || user.role !== "TEACHER" || !user.teacher || !(await verifySecret(body.password, user.passwordHash))) {
    throw new HttpError(401, "INVALID_CREDENTIALS");
  }
  await prisma.user.update({ where: { id: user.id }, data: { lastSeenAt: new Date() } });
  res.json({ token: signToken({ sub: user.id, role: "TEACHER", pid: user.teacher.id }), user: { role: "TEACHER", id: user.teacher.id, fullName: user.teacher.fullName, email: user.email, language: user.teacher.language } });
}));

// ───────────── Student onboarding ─────────────
authRouter.get("/join/:code", joinLimiter, ah(async (req, res) => {
  const c = parse(code, req.params.code);
  const cls = await prisma.class.findUnique({ where: { accessCode: c }, select: { name: true, joinOpen: true, teacher: { select: { fullName: true } } } });
  if (!cls) throw notFound("CLASS_NOT_FOUND");
  res.json({ className: cls.name, teacherName: cls.teacher.fullName, joinOpen: cls.joinOpen, avatars: AVATARS.map((a) => a.id), starterHouses: STARTER_HOUSE_IDS });
}));

authRouter.post("/student/join", joinLimiter, ah(async (req, res) => {
  const body = parse(z.object({
    code, fullName, username: usernameSchema, password: studentPassword,
    avatar: z.enum(AVATARS.map((a) => a.id) as [string, ...string[]]),
    starterHouse: z.enum(STARTER_HOUSE_IDS as unknown as [string, ...string[]]),
    cityName: z.string().trim().min(2).max(40).optional(),
  }), req.body);
  const cls = await prisma.class.findUnique({ where: { accessCode: body.code } });
  if (!cls) throw notFound("CLASS_NOT_FOUND");
  if (!cls.joinOpen) throw forbidden("JOIN_CLOSED", "The teacher has closed joining for this class");
  const normalized = normalizeName(body.fullName);
  try {
    const result = await transaction(async (tx) => {
      if (await tx.user.findFirst({ where: { OR: [{ username: body.username }, { email: body.username }] }, select: { id: true } })) throw conflict("USERNAME_TAKEN", "This login is already taken");
      const user = await tx.user.create({ data: { role: "STUDENT", username: body.username, passwordHash: await hashSecret(body.password), lastSeenAt: new Date() } });
      const student = await tx.studentProfile.create({ data: { userId: user.id, fullName: body.fullName.replace(/\s+/g, " "), avatar: body.avatar } });
      await tx.classMembership.create({ data: { classId: cls.id, studentId: student.id, normalizedName: normalized } });
      await createCityForStudent(tx, student.id, body.cityName ?? `${body.fullName.split(" ")[0]}`, body.starterHouse, mergeEconomy(cls.economy));
      return { user, student };
    });
    const [card] = await studentCards({ studentId: result.student.id });
    emitTo(rooms.classTeachers(cls.id), EV.STUDENT_JOINED, card);
    res.status(201).json({
      token: signToken({ sub: result.user.id, role: "STUDENT", pid: result.student.id }),
      user: { role: "STUDENT", id: result.student.id, fullName: result.student.fullName, avatar: result.student.avatar, classId: cls.id, className: cls.name, username: body.username },
    });
  } catch (e) {
    if (e instanceof HttpError) throw e;
    // Unique (classId, normalizedName) prevents duplicate identities in a class; unique username too.
    if (isUniqueViolation(e)) {
      const target = String((e as { meta?: { target?: unknown } }).meta?.target ?? "");
      if (target.includes("username")) throw conflict("USERNAME_TAKEN", "This login is already taken");
      throw conflict("NAME_TAKEN", "A student with this name already exists in this class.");
    }
    throw e;
  }
}));

/**
 * Unified login for returning users: teachers with email, students with their login.
 * The same error is returned for an unknown login and a wrong password.
 */
authRouter.post("/login", loginLimiter, ah(async (req, res) => {
  const body = parse(z.object({ login: z.string().trim().min(1).max(200), password: z.string().min(1).max(200) }), req.body);
  const login = body.login.normalize("NFKC").toLocaleLowerCase();
  // A student's login may look like an e-mail, so "@" matches both teacher e-mails and student logins.
  const candidates = await prisma.user.findMany({
    where: login.includes("@") ? { OR: [{ email: login }, { username: login }] } : { username: login },
    include: { teacher: true, student: { include: { membership: { include: { class: { select: { id: true, name: true } } } } } } },
    take: 2,
  });
  let user: (typeof candidates)[number] | undefined;
  for (const c of candidates) if (await verifySecret(body.password, c.passwordHash)) { user = c; break; }
  if (!user) throw new HttpError(401, "INVALID_CREDENTIALS");
  await prisma.user.update({ where: { id: user.id }, data: { lastSeenAt: new Date() } });
  if (user.role === "TEACHER" && user.teacher) {
    return res.json({ token: signToken({ sub: user.id, role: "TEACHER", pid: user.teacher.id }), user: { role: "TEACHER", id: user.teacher.id, fullName: user.teacher.fullName, email: user.email, language: user.teacher.language } });
  }
  const s = user.student;
  if (!s?.membership) throw new HttpError(401, "INVALID_CREDENTIALS");
  res.json({
    token: signToken({ sub: user.id, role: "STUDENT", pid: s.id }),
    user: { role: "STUDENT", id: s.id, fullName: s.fullName, avatar: s.avatar, classId: s.membership.class.id, className: s.membership.class.name, username: user.username },
  });
}));

/** Legacy return login (accounts created before logins existed): class code + full name + PIN/password. */
authRouter.post("/student/login", loginLimiter, ah(async (req, res) => {
  const body = parse(z.object({ code, fullName: z.string().trim().min(1).max(80), pin: z.string().min(1).max(10) }), req.body);
  const m = await prisma.classMembership.findFirst({
    where: { class: { accessCode: body.code }, normalizedName: normalizeName(body.fullName) },
    include: { student: { include: { user: true } }, class: { select: { id: true, name: true } } },
  });
  if (!m || !(await verifySecret(body.pin, m.student.user.passwordHash))) throw new HttpError(401, "INVALID_CREDENTIALS");
  res.json({
    token: signToken({ sub: m.student.userId, role: "STUDENT", pid: m.studentId }),
    user: { role: "STUDENT", id: m.studentId, fullName: m.student.fullName, avatar: m.student.avatar, classId: m.class.id, className: m.class.name },
  });
}));

authRouter.get("/me", requireAuth, ah(async (req, res) => {
  const a = req.auth!;
  if (a.role === "TEACHER") {
    const t = await prisma.teacherProfile.findUnique({ where: { id: a.pid }, include: { user: { select: { email: true } } } });
    if (!t) throw new HttpError(401, "ACCOUNT_NOT_FOUND");
    return res.json({ user: { role: "TEACHER", id: t.id, fullName: t.fullName, email: t.user.email, language: t.language } });
  }
  const s = await prisma.studentProfile.findUnique({ where: { id: a.pid }, include: { user: { select: { username: true } }, membership: { include: { class: { select: { id: true, name: true } } } } } });
  if (!s || !s.membership) throw new HttpError(401, "ACCOUNT_NOT_FOUND");
  res.json({ user: { role: "STUDENT", id: s.id, fullName: s.fullName, avatar: s.avatar, classId: s.membership.class.id, className: s.membership.class.name, username: s.user.username } });
}));

/** Any signed-in user changes their own password (current password required). */
authRouter.post("/me/password", requireAuth, loginLimiter, ah(async (req, res) => {
  const b = parse(z.object({ current: z.string().min(1).max(200), next: z.string().min(6).max(200) }), req.body);
  const user = await prisma.user.findUnique({ where: { id: req.auth!.sub } });
  if (!user || !(await verifySecret(b.current, user.passwordHash))) throw new HttpError(401, "INVALID_CREDENTIALS");
  await prisma.user.update({ where: { id: user.id }, data: { passwordHash: await hashSecret(b.next) } });
  res.json({ ok: true });
}));

authRouter.patch("/me/language", requireAuth, ah(async (req, res) => {
  const { language } = parse(z.object({ language: z.enum(["ky", "ru", "en"]) }), req.body);
  if (req.auth!.role !== "TEACHER") throw badRequest("ONLY_TEACHERS_STORE_LANGUAGE");
  await prisma.teacherProfile.update({ where: { id: req.auth!.pid }, data: { language } });
  res.json({ ok: true });
}));
