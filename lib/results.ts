import { RequestError, textField } from "./policies";

export const TERMS = ["First Term", "Second Term", "Third Term"] as const;
export interface ScoreRow { subject: string; ca: number; exam: number; total: number; grade: string; }

export function getGrade(total: number): string {
  if (total >= 80) return "A";
  if (total >= 70) return "B";
  if (total >= 60) return "C";
  if (total >= 50) return "D";
  if (total >= 40) return "E";
  return "F";
}

export function termKey(year: unknown, term: unknown): string {
  if (typeof year !== "string" || !/^\d{4}-\d{4}$/.test(year) || Number(year.slice(5)) !== Number(year.slice(0, 4)) + 1 || !TERMS.some(t => t === term)) throw new RequestError("Invalid academic year or term.");
  return `${year}-${term}`;
}

export function validateScores(value: unknown): ScoreRow[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > 50) throw new RequestError("Enter between 1 and 50 subjects.");
  const subjects = new Set<string>();
  return value.map(row => {
    if (!row || typeof row !== "object") throw new RequestError("Invalid score row.");
    const subject = textField(row.subject, "Subject", 100);
    if (subjects.has(subject.toLowerCase())) throw new RequestError("Duplicate subject.");
    subjects.add(subject.toLowerCase());
    if (typeof row.ca !== "number" || !Number.isFinite(row.ca) || row.ca < 0 || row.ca > 40 || typeof row.exam !== "number" || !Number.isFinite(row.exam) || row.exam < 0 || row.exam > 60) throw new RequestError(`Invalid scores for ${subject}: CA must be 0–40 and exam 0–60.`);
    const total = Math.round((row.ca + row.exam) * 100) / 100;
    return { subject, ca: row.ca, exam: row.exam, total, grade: getGrade(total) };
  });
}

export function rankResults(entries: { id: string; scores: unknown }[]): Map<string, number> {
  const totals = entries.map(e => ({ id: e.id, total: Math.round(validateScores(e.scores).reduce((sum, s) => sum + s.total, 0) * 100) / 100 }));
  const sorted = totals.map(t => t.total).sort((a, b) => b - a);
  return new Map(totals.map(t => [t.id, sorted.indexOf(t.total) + 1]));
}

export function draftUpdate(scores: unknown, remark: unknown) {
  if (typeof remark !== "string" || remark.length > 2000) throw new RequestError("Remark must be at most 2000 characters.");
  return { scores: validateScores(scores), remark: remark.trim(), published: false, position: null, totalStudents: null };
}
