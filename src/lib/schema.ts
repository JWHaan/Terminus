import { pgTable, serial, text, real, timestamp } from "drizzle-orm/pg-core";

export const events = pgTable("events", {
  eventId: serial("event_id").primaryKey(),
  courseCode: text("course_code"),
  courseName: text("course_name"),
  title: text("title").notNull(),
  kind: text("kind").notNull(),
  dueDate: text("due_date").notNull(),
  dueTime: text("due_time"),
  weight: text("weight"),
  description: text("description"),
  sourceQuote: text("source_quote"),
  sourceFile: text("source_file"),
  createdAt: timestamp("created_at").defaultNow(),
});

export const tasks = pgTable("tasks", {
  taskId: serial("task_id").primaryKey(),
  eventId: serial("event_id")
    .references(() => events.eventId, { onDelete: "cascade" })
    .notNull(),
  taskTitle: text("task_title").notNull(),
  details: text("details"),
  estimatedHours: real("estimated_hours").notNull().default(1),
  priority: text("priority").notNull().default("medium"),
  status: text("status").notNull().default("todo"),
  createdAt: timestamp("created_at").defaultNow(),
});

export type EventRow = typeof events.$inferSelect;
export type TaskRow = typeof tasks.$inferSelect;
