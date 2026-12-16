import type { Server as HttpServer } from "node:http";
import { Server, type Socket } from "socket.io";
import { EV } from "@empire/shared";
import { verifyToken, type TokenPayload } from "./auth/auth.js";
import { config } from "./config.js";
import { prisma } from "./db.js";

let io: Server | null = null;

/** studentId → number of open sockets (a student may have several tabs/devices). */
const onlineStudents = new Map<string, number>();
/** studentId → classId, cached for presence events. */
const studentClass = new Map<string, string>();

export const rooms = {
  classTeachers: (classId: string) => `class:${classId}:teachers`,
  classStudents: (classId: string) => `class:${classId}:students`,
  student: (studentId: string) => `student:${studentId}`,
  city: (studentId: string) => `city:${studentId}`,
};

export function isOnline(studentId: string): boolean {
  return (onlineStudents.get(studentId) ?? 0) > 0;
}

export function onlineIn(studentIds: string[]): number {
  return studentIds.filter(isOnline).length;
}

export function emitTo(room: string, event: string, payload: unknown) {
  io?.to(room).emit(event, payload);
}

async function teacherOwnsClass(teacherId: string, classId: string) {
  const c = await prisma.class.findFirst({ where: { id: classId, teacherId }, select: { id: true } });
  return !!c;
}

async function teacherOwnsStudent(teacherId: string, studentId: string) {
  const m = await prisma.classMembership.findFirst({ where: { studentId, class: { teacherId } }, select: { id: true } });
  return !!m;
}

export function initRealtime(server: HttpServer) {
  io = new Server(server, { cors: { origin: config.origins, credentials: true } });

  io.use((socket, next) => {
    const token = socket.handshake.auth?.token as string | undefined;
    if (!token) return next(new Error("UNAUTHENTICATED"));
    try {
      socket.data.auth = verifyToken(token);
      next();
    } catch {
      next(new Error("INVALID_TOKEN"));
    }
  });

  io.on("connection", async (socket: Socket) => {
    const auth = socket.data.auth as TokenPayload;

    if (auth.role === "STUDENT") {
      const m = await prisma.classMembership.findUnique({ where: { studentId: auth.pid }, select: { classId: true } });
      if (!m) return socket.disconnect(true);
      studentClass.set(auth.pid, m.classId);
      socket.join([rooms.student(auth.pid), rooms.classStudents(m.classId), rooms.city(auth.pid)]);
      const before = onlineStudents.get(auth.pid) ?? 0;
      onlineStudents.set(auth.pid, before + 1);
      await prisma.user.update({ where: { id: auth.sub }, data: { lastSeenAt: new Date() } }).catch(() => {});
      if (before === 0) emitTo(rooms.classTeachers(m.classId), EV.STUDENT_ONLINE, { studentId: auth.pid });

      socket.on("disconnect", async () => {
        const n = (onlineStudents.get(auth.pid) ?? 1) - 1;
        if (n <= 0) {
          onlineStudents.delete(auth.pid);
          emitTo(rooms.classTeachers(m.classId), EV.STUDENT_OFFLINE, { studentId: auth.pid });
        } else onlineStudents.set(auth.pid, n);
        await prisma.user.update({ where: { id: auth.sub }, data: { lastSeenAt: new Date() } }).catch(() => {});
      });
      return;
    }

    // Teacher sockets subscribe explicitly to classes / cities they own.
    socket.on(EV.WATCH_CLASS, async (classId: unknown, ack?: (r: unknown) => void) => {
      if (typeof classId !== "string" || !(await teacherOwnsClass(auth.pid, classId))) return ack?.({ ok: false });
      socket.join(rooms.classTeachers(classId));
      const members = await prisma.classMembership.findMany({ where: { classId }, select: { studentId: true } });
      ack?.({ ok: true, online: members.map((x) => x.studentId).filter(isOnline) });
    });
    socket.on(EV.WATCH_CITY, async (studentId: unknown, ack?: (r: unknown) => void) => {
      if (typeof studentId !== "string" || !(await teacherOwnsStudent(auth.pid, studentId))) return ack?.({ ok: false });
      socket.join(rooms.city(studentId));
      ack?.({ ok: true, online: isOnline(studentId) });
    });
    socket.on(EV.UNWATCH_CITY, (studentId: unknown) => {
      if (typeof studentId === "string") socket.leave(rooms.city(studentId));
    });
  });

  return io;
}

export async function closeRealtime() {
  await new Promise<void>((r) => (io ? io.close(() => r()) : r()));
  io = null;
  onlineStudents.clear();
}
