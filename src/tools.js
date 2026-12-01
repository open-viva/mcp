import { z } from "zod";
import { addDays, iso, parseDate, today } from "@open-viva/js-sdk";

// skips the request when the homework is already in the wanted state
async function markDone(cv, evtId, done) {
  const before = await cv.homework(evtId);
  if (!before) throw new Error(`homework ${evtId} not found`);
  if (!!before.homeworkMarkedDone === done) return { item: before, changed: false };
  const item = await cv.setHomeworkDone(before, done);
  return { item: item ?? { ...before, homeworkMarkedDone: done }, changed: true };
}

// registers every tool and prompt, saveAttachment depends on the runtime
export function registerTools(server, cv, { saveAttachment }) {

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "use YYYY-MM-DD");
const arr = (x) => (Array.isArray(x) ? x : []);
const nonEmpty = (a) => (Array.isArray(a) && a.length ? a : undefined);
const weekday = (d) => d.toLocaleDateString("en-US", { weekday: "long" });

// register a tool with shared error handling
function tool(name, description, shape, fn, readOnly = true) {
  server.registerTool(
    name,
    { description, inputSchema: shape, annotations: { readOnlyHint: readOnly } },
    async (args) => {
      try {
        const out = await fn(args ?? {});
        // tools can return ready made mcp content
        if (Array.isArray(out?.content)) return out;
        const text = typeof out === "string" ? out : JSON.stringify(out, null, 1);
        return { content: [{ type: "text", text }] };
      } catch (e) {
        return { content: [{ type: "text", text: `error: ${e.message}` }], isError: true };
      }
    },
  );
}

// mappers keep payloads small
const hwOut = (h) => ({
  evtId: h.evtId,
  subject: h.subjectDesc,
  teacher: h.teacherName,
  text: h.homeworkDesc,
  assigned: h.assignmentDate,
  due: h.expiryDate,
  done: !!(h.homeworkMarkedDone || h.homeworkDone),
  newMessages: h.newMessages || undefined,
  teacherFiles: nonEmpty(h.teacherFiles),
  teacherLinks: nonEmpty(h.teacherLinks),
  studentFiles: nonEmpty(h.studentFiles),
  correctedFiles: nonEmpty(h.correctedFiles),
});

const noticeOut = (n) => ({
  pubId: n.pubId,
  evtCode: n.evtCode,
  date: String(n.pubDT ?? "").slice(0, 10),
  number: n.cntNum,
  title: n.cntTitle,
  category: n.cntCategory,
  read: !!n.readStatus,
  validTo: n.cntValidTo,
  attachments: arr(n.attachments).map((a) => ({ attachNum: a.attachNum, fileName: a.fileName })),
  needsReply: n.needReply || undefined,
  needsJoin: n.needJoin || undefined,
  needsFile: n.needFile || undefined,
  needsSign: n.needSign || undefined,
});

tool("get_profile", "student profile: name, class, school year", {}, async () => {
  const me = await cv.whoami();
  return {
    name: `${me.nome} ${me.cognome}`.trim(),
    class: me.classe_desc,
    schoolYearStart: me.anno_scol,
    id: me.id,
  };
});

tool(
  "get_homeworks",
  "list homeworks. defaults to the ones not done yet (overdue included), sorted by due date. each item has an evtId to use with mark_homework_done",
  {
    status: z.enum(["pending", "done", "all"]).default("pending").describe("which homeworks to return"),
    due_from: date.optional().describe("only homeworks due on or after this day"),
    due_to: date.optional().describe("only homeworks due on or before this day"),
  },
  async ({ status = "pending", due_from, due_to }) => {
    const now = iso(today());
    let list = (await cv.homeworks()).map(hwOut);
    if (status === "pending") list = list.filter((h) => !h.done);
    if (status === "done") list = list.filter((h) => h.done);
    if (due_from) list = list.filter((h) => h.due && h.due >= due_from);
    if (due_to) list = list.filter((h) => h.due && h.due <= due_to);
    list.sort((a, b) => String(a.due).localeCompare(String(b.due)));
    return {
      today: now,
      count: list.length,
      homeworks: list.map((h) => ({ ...h, overdue: !h.done && h.due && h.due < now ? true : undefined })),
    };
  },
);

tool(
  "mark_homework_done",
  "mark a homework as done, or undo it with done=false. needs the evtId from get_homeworks",
  {
    evtId: z.number().int().describe("evtId of the homework"),
    done: z.boolean().default(true).describe("true to mark as done, false to undo"),
  },
  async ({ evtId, done = true }) => {
    const { item, changed } = await markDone(cv, evtId, done);
    return { changed, homework: hwOut(item) };
  },
  false,
);

tool(
  "get_grades",
  "list grades, newest first. can filter by subject text, period number and a max count",
  {
    subject: z.string().optional().describe("case insensitive part of the subject name"),
    period: z.number().int().optional().describe("period number (periodPos), e.g. 1 or 2"),
    since: date.optional().describe("only grades on or after this day"),
    last: z.number().int().min(1).max(200).optional().describe("keep only the newest n grades"),
    include_canceled: z.boolean().default(false),
  },
  async ({ subject, period, since, last, include_canceled = false }) => {
    let g = await cv.grades();
    if (!include_canceled) g = g.filter((x) => !x.canceled);
    if (subject) g = g.filter((x) => String(x.subjectDesc).toLowerCase().includes(subject.toLowerCase()));
    if (period !== undefined) g = g.filter((x) => x.periodPos === period);
    if (since) g = g.filter((x) => x.evtDate >= since);
    g.sort((a, b) => String(b.evtDate).localeCompare(String(a.evtDate)));
    if (last) g = g.slice(0, last);
    return {
      count: g.length,
      grades: g.map((x) => ({
        date: x.evtDate,
        subject: x.subjectDesc,
        grade: x.displayValue,
        value: x.decimalValue,
        kind: x.componentDesc,
        weight: x.weightFactor,
        period: x.periodDesc,
        notes: x.notesForFamily || undefined,
        teacher: x.teacherName,
        canceled: x.canceled || undefined,
        noAverage: x.noAverage || undefined,
      })),
    };
  },
);

tool("get_averages", "averages per subject (per period and overall) plus the general average per period", {}, async () => {
  const d = await cv.averages();
  const obj = (x) => (x && !Array.isArray(x) ? x : {});
  const avg = (p) => (p ? { period: p.periodDesc, average: p.average, grades: p.gradeCount } : undefined);
  return {
    subjects: Object.values(obj(d.subjectAverages)).map((s) => ({
      subject: s.subjectDesc,
      overall: s.globalAverage?.average ?? null,
      gradeCount: s.globalAverage?.gradeCount ?? 0,
      periods: Object.values(obj(s.periodAverages)).map(avg),
    })),
    general: Object.values(obj(d.generalAverages)).map((p) => ({
      period: p.periodDesc,
      average: p.average,
      subjects: p.subjectCount,
    })),
  };
});

tool(
  "get_agenda",
  "agenda events (teacher notes like tests, classroom bookings, homework entries). defaults to the next 14 days",
  {
    from: date.optional().describe("start day, default today"),
    to: date.optional().describe("end day, default 14 days after the start"),
    code: z.enum(["all", "AGNT", "AGHW", "AGCR"]).default("all").describe("AGNT notes, AGHW homework, AGCR classroom"),
  },
  async ({ from, to, code = "all" }) => {
    const a = from ? parseDate(from) : today();
    const b = to ? parseDate(to) : addDays(a, 14);
    const ev = await cv.agenda(a, b, code);
    return {
      from: iso(a),
      to: iso(b),
      events: ev.map((e) => ({
        id: e.evtId,
        type: e.evtCode,
        start: e.evtDatetimeBegin,
        end: e.evtDatetimeEnd,
        fullDay: e.isFullDay,
        subject: e.subjectDesc || undefined,
        author: e.authorName,
        notes: e.notes,
        homeworkId: e.homeworkId || undefined,
      })),
    };
  },
);

tool(
  "get_lessons",
  "what was taught in class (topics per lesson). defaults to today",
  {
    from: date.optional().describe("start day, default today"),
    to: date.optional().describe("end day, default same as start"),
  },
  async ({ from, to }) => {
    const a = from ? parseDate(from) : today();
    const b = to ? parseDate(to) : a;
    const l = await cv.lessons(a, b);
    return l.map((x) => ({
      date: x.evtDate,
      hour: x.evtHPos,
      hours: x.evtDuration,
      subject: x.subjectDesc,
      teacher: x.authorName,
      type: x.lessonType,
      topic: x.lessonArg,
    }));
  },
);

tool(
  "get_absences",
  "absences, late entries and early exits with their justification state. all year if no dates are given",
  {
    from: date.optional(),
    to: date.optional(),
  },
  async ({ from, to }) => {
    const kinds = { ABA0: "absence", ABR0: "late entry", ABR1: "short late entry", ABU0: "early exit" };
    const ev = await cv.absences(from && to ? parseDate(from) : undefined, from && to ? parseDate(to) : undefined);
    return ev.map((e) => ({
      date: e.evtDate,
      type: kinds[e.evtCode] ?? e.evtCode,
      hour: e.evtHPos ?? undefined,
      justified: !!e.isJustified,
      pendingApproval: !e.isJustified && e.webJustifStatus === 1 ? true : undefined,
      reason: e.justifReasonDesc || undefined,
    }));
  },
);

tool(
  "get_noticeboard",
  "noticeboard (bacheca) notices, newest first, with attachment names. use read_notice for the full text",
  {
    unread_only: z.boolean().default(false),
    search: z.string().optional().describe("case insensitive text to look for in the title"),
    limit: z.number().int().min(1).max(100).default(20),
  },
  async ({ unread_only = false, search, limit = 20 }) => {
    let n = await cv.notices();
    if (unread_only) n = n.filter((x) => !x.readStatus);
    if (search) n = n.filter((x) => String(x.cntTitle).toLowerCase().includes(search.toLowerCase()));
    n.sort((a, b) => String(b.pubDT).localeCompare(String(a.pubDT)));
    return { total: n.length, notices: n.slice(0, limit).map(noticeOut) };
  },
);

tool(
  "read_notice",
  "read the text of a notice. note: the school sees it as read afterwards",
  {
    evtCode: z.string().describe("evtCode from get_noticeboard, e.g. CF"),
    pubId: z.number().int().describe("pubId from get_noticeboard"),
  },
  async ({ evtCode, pubId }) => {
    const d = await cv.readNotice(evtCode, pubId);
    const meta = (await cv.notices()).find((x) => x.pubId === pubId && x.evtCode === evtCode);
    return {
      title: d.item?.title,
      text: d.item?.text,
      attachments: meta ? noticeOut(meta).attachments : undefined,
      reply: d.reply,
    };
  },
  false,
);

tool(
  "download_notice_attachment",
  "download a notice attachment. local servers save it to disk and return the path, hosted ones return the file itself",
  {
    evtCode: z.string(),
    pubId: z.number().int(),
    attachNum: z.number().int().default(1).describe("attachNum from get_noticeboard"),
  },
  async ({ evtCode, pubId, attachNum = 1 }) => {
    const meta = (await cv.notices()).find((x) => x.pubId === pubId && x.evtCode === evtCode);
    const name = arr(meta?.attachments).find((a) => a.attachNum === attachNum)?.fileName;
    return saveAttachment(cv, { evtCode, pubId, attachNum, name });
  },
);

tool(
  "get_week_overview",
  "planning view: pending homeworks grouped by due day, plus agenda events (tests, bookings), plus overdue work. use it to build a study schedule",
  {
    start: date.optional().describe("first day, default today"),
    days: z.number().int().min(1).max(31).default(7),
  },
  async ({ start, days = 7 }) => {
    const a = start ? parseDate(start) : today();
    const b = addDays(a, days - 1);
    const from = iso(a);
    const to = iso(b);

    const [hws, events] = await Promise.all([cv.homeworks(), cv.agenda(a, b)]);
    const pending = hws.filter((h) => !(h.homeworkMarkedDone || h.homeworkDone)).map(hwOut);
    const evs = events.filter((e) => e.evtCode !== "AGHW");

    const out = [];
    for (let i = 0; i < days; i++) {
      const d = addDays(a, i);
      const key = iso(d);
      out.push({
        date: key,
        weekday: weekday(d),
        homeworkDue: pending.filter((h) => h.due === key),
        events: evs
          .filter((e) => String(e.evtDatetimeBegin).startsWith(key))
          .map((e) => ({ type: e.evtCode, subject: e.subjectDesc || undefined, notes: e.notes, start: e.evtDatetimeBegin })),
      });
    }

    return {
      range: { from, to },
      overdue: pending.filter((h) => h.due && h.due < from),
      days: out,
      laterPending: pending.filter((h) => h.due && h.due > to).map((h) => ({ evtId: h.evtId, subject: h.subject, due: h.due, text: h.text })),
      undatedPending: pending.filter((h) => !h.due),
    };
  },
);

server.registerPrompt(
  "plan_my_week",
  { description: "build a day by day study plan from homeworks, tests and notices" },
  () => ({
    messages: [
      {
        role: "user",
        content: {
          type: "text",
          text:
            "use get_week_overview and get_noticeboard (unread only) to plan my week. " +
            "list overdue work first, then give me a day by day schedule that spreads the homework before each deadline, " +
            "leaves time to study before any test, and keeps free days light. keep it short.",
        },
      },
    ],
  }),
);

}
