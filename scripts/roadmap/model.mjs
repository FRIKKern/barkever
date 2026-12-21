const tableRows = (md, idPattern) =>
  md.split("\n")
    .filter((line) => line.startsWith("|"))
    .map((line) => line.split("|").slice(1, -1).map((cell) => cell.trim()))
    .filter(([id]) => idPattern.test(id));

export const readPlan = (md) =>
  tableRows(md, /^P\d$/).map(([id, name, after, reward]) => ({
    id,
    name,
    after: after.split(",").map((s) => s.trim()).filter(Boolean),
    reward,
  }));

export const readHeading = (md) => md.match(/^Heading to: (.+)$/m)?.[1] ?? "";

export const readP7Triage = (md) =>
  tableRows(md.split(/^## /m).find((section) => /^P7 triage\r?\n/.test(section)) ?? "", /^(?!Item$|[-:]+$).+/);

export const readJourneys = (md) =>
  tableRows(md, /^J\d\d$/).map(([id, name, rule]) => ({ id, name, rule: rule.split(/(?<=\.)\s|;\s/)[0].replace(/\.$/, "") }));

const pad = (n) => `J${String(n).padStart(2, "0")}`;

const journeysIn = (text) => {
  const named = [];
  for (const [, from, to] of text.matchAll(/\bJ(\d\d)(?:\s*(?:to|–|-)\s*J(\d\d))?\b/g)) {
    for (let n = Number(from); n <= Number(to ?? from); n++) named.push(pad(n));
  }
  return [...new Set(named)];
};
const isLive = (task) => task.lifecycle_status !== "cancelled";
const isDone = (task) => task.lifecycle_status === "done";
const isMilestone = (task) => /^P\d /.test(task.title);
const itemKey = (title) => title.trim().toLowerCase();
const filedStatuses = new Set(["open", "in_progress", "blocked", "done"]);
// A drop reason needs words. A lone dash or other mark is a blank cell.
const hasWords = (text = "") => /[\p{L}\p{N}]/u.test(text);
const taskCell = (cell = "") => cell.replace(/^`([^`]*)`$/, "$1").trim();

function unresolvedP7(title, children, triage) {
  const listed = title?.match(/^P7 Later:\s*(.+)$/)?.[1].split(",").map((item) => item.trim()) ?? [];
  if (!listed.length || listed.includes("") || new Set(listed.map(itemKey)).size !== listed.length) {
    return ["Check the item list in the Barkpark task title."];
  }
  const items = new Map([...listed, ...triage.map(([item]) => item)].map((item) => [itemKey(item), item]));
  return [...items].flatMap(([key, item]) => {
    const rows = triage.filter(([name]) => itemKey(name) === key);
    const [, said = "", named = ""] = rows[0] ?? [];
    const reason = hasWords(said);
    const cell = taskCell(named);
    const tasks = children.filter((task) => isLive(task) && itemKey(task.title) === key);
    if (rows.length > 1 || tasks.length > 1 || (reason && (tasks.length || cell))) {
      return [`Keep one outcome for “${item}”.`];
    }
    const [task] = tasks;
    const filed = task && filedStatuses.has(task.lifecycle_status) && /^task-[0-9a-f]+$/.test(task.doc_id) &&
      children.filter((child) => child.doc_id === task.doc_id).length === 1;
    if (!reason && !filed) return [`File “${item}” as its own child task or record a drop reason.`];
    return cell && cell !== task?.doc_id ? [`Make the Task cell for “${item}” name ${task.doc_id}.`] : [];
  });
}

export function buildModel({ plan, heading, journeys, goal, details, p7Triage = [], specs, asOf }) {
  if (plan.length === 0) throw new Error("docs/ROADMAP.md has no milestone rows");
  if (journeys.length === 0) throw new Error("JOURNEYS.md has no journey rows");
  const owner = new Map();
  const criteriaOf = (id) => {
    const criteria = details[id]?.doc.content?.acceptance_criteria;
    if (!Array.isArray(criteria)) throw new Error(`the board gave no acceptance criteria for ${id}`);
    if (id === "P7" && criteria.length === 0) throw new Error("The Barkpark task is missing the P7 acceptance criterion.");
    return criteria;
  };
  for (const { id } of plan) {
    for (const { criterion } of criteriaOf(id)) for (const j of journeysIn(criterion)) if (!owner.has(j)) owner.set(j, id);
  }
  const loose = goal.children.filter((task) => isLive(task) && !isMilestone(task));
  const ownerOfLoose = (task) => journeysIn(task.title).map((j) => owner.get(j)).find(Boolean);
  const p7 = details.P7;
  const p7Pending = p7
    ? unresolvedP7(goal.children.find((task) => task.doc_id === p7.doc.doc_id)?.title, p7.children, p7Triage)
    : [];

  const milestones = plan.map((row) => {
    const detail = details[row.id];
    const tasks = [...detail.children.filter(isLive), ...loose.filter((task) => ownerOfLoose(task) === row.id)];
    const triaged = row.id !== "P7" || p7Pending.length === 0;
    const criteria = criteriaOf(row.id).map(({ criterion, met, evidence }, index) => ({
      index,
      text: criterion,
      met: Boolean(triaged && met),
      evidenced: Boolean(triaged && met && evidence),
      journeys: journeysIn(criterion),
    }));
    const tasksDone = tasks.filter(isDone).length;
    const met = criteria.filter((c) => c.met).length;
    const done = detail.doc.lifecycle_status === "done" &&
      (row.id !== "P7" || (triaged && met === criteria.length));
    const status = done ? "done" : tasksDone + met > 0 ? "moving" : "ahead";
    return { ...row, task: detail.doc.doc_id, status, criteria, met, tasksDone, tasksTotal: tasks.length };
  });

  const allTasks = [...plan.flatMap(({ id }) => details[id].children.filter(isLive)), ...loose];
  const journeyRows = journeys.map((j) => {
    const naming = milestones.flatMap((m) => m.criteria).filter((c) => c.journeys.includes(j.id));
    const signed = naming.length > 0 && naming.every((c) => c.evidenced);
    const status = signed ? "signed" : specs.has(j.id) ? "spec" : "missing";
    const openTasks = allTasks.filter((task) => !isDone(task) && journeysIn(task.title).includes(j.id)).length;
    return { ...j, status, openTasks, milestone: owner.get(j.id) ?? "" };
  });

  return {
    asOf,
    heading,
    milestones,
    now: milestones.find((m) => m.status === "moving")?.id ?? "",
    journeys: journeyRows,
    p7Pending,
    upkeepOpen: loose.filter((task) => !isDone(task) && !ownerOfLoose(task)).length,
  };
}
