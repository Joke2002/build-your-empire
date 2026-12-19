-- Teacher-defined courses ("Нагрузка") and the groups they are taught in
CREATE TABLE "Course" (
    "id" TEXT NOT NULL,
    "teacherId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "color" TEXT NOT NULL DEFAULT '#4f8cff',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "Course_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "Course_teacherId_idx" ON "Course"("teacherId");
ALTER TABLE "Course" ADD CONSTRAINT "Course_teacherId_fkey" FOREIGN KEY ("teacherId") REFERENCES "TeacherProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "CourseClass" (
    "courseId" TEXT NOT NULL,
    "classId" TEXT NOT NULL,
    CONSTRAINT "CourseClass_pkey" PRIMARY KEY ("courseId","classId")
);
CREATE INDEX "CourseClass_classId_idx" ON "CourseClass"("classId");
ALTER TABLE "CourseClass" ADD CONSTRAINT "CourseClass_courseId_fkey" FOREIGN KEY ("courseId") REFERENCES "Course"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CourseClass" ADD CONSTRAINT "CourseClass_classId_fkey" FOREIGN KEY ("classId") REFERENCES "Class"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Questions belong to a course; the fixed subject is no longer required
ALTER TABLE "Question" ADD COLUMN "courseId" TEXT;
ALTER TABLE "Question" ALTER COLUMN "subject" SET DEFAULT 'CS';
CREATE INDEX "Question_courseId_idx" ON "Question"("courseId");
ALTER TABLE "Question" ADD CONSTRAINT "Question_courseId_fkey" FOREIGN KEY ("courseId") REFERENCES "Course"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Saved tests: course + description, assignable to many groups
ALTER TABLE "Quiz" ADD COLUMN "courseId" TEXT;
ALTER TABLE "Quiz" ADD COLUMN "description" TEXT NOT NULL DEFAULT '';
ALTER TABLE "Quiz" ADD COLUMN "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE "Quiz" ADD CONSTRAINT "Quiz_courseId_fkey" FOREIGN KEY ("courseId") REFERENCES "Course"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "QuizAssignment" (
    "id" TEXT NOT NULL,
    "quizId" TEXT NOT NULL,
    "classId" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "assignedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "dueAt" TIMESTAMP(3),
    CONSTRAINT "QuizAssignment_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "QuizAssignment_quizId_classId_key" ON "QuizAssignment"("quizId", "classId");
CREATE INDEX "QuizAssignment_classId_idx" ON "QuizAssignment"("classId");
ALTER TABLE "QuizAssignment" ADD CONSTRAINT "QuizAssignment_quizId_fkey" FOREIGN KEY ("quizId") REFERENCES "Quiz"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "QuizAssignment" ADD CONSTRAINT "QuizAssignment_classId_fkey" FOREIGN KEY ("classId") REFERENCES "Class"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Existing tests that were attached to one class become assignments of that class
INSERT INTO "QuizAssignment" ("id", "quizId", "classId")
SELECT gen_random_uuid()::text, "id", "classId" FROM "Quiz" WHERE "classId" IS NOT NULL;

-- Answers given inside an assigned test
ALTER TABLE "StudentAnswer" ADD COLUMN "assignmentId" TEXT;
CREATE INDEX "StudentAnswer_assignmentId_idx" ON "StudentAnswer"("assignmentId");
ALTER TABLE "StudentAnswer" ADD CONSTRAINT "StudentAnswer_assignmentId_fkey" FOREIGN KEY ("assignmentId") REFERENCES "QuizAssignment"("id") ON DELETE SET NULL ON UPDATE CASCADE;
