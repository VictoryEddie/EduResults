import { getGrade, ScoreRow, termKey, validateScores } from "./results";

export interface ReportData {
  studentId: string; studentName: string; parentEmail: string; className: string;
  termKey: string; term: string; year: string; teacherName: string;
  scores: ScoreRow[]; remark: string; position: string; rank: number;
  totalStudents: number; promotionStatus: string; termEndDate: string | null;
  published: boolean; total: number; average: number; overallGrade: string;
}
export function ordinal(n: number) {
  const tail = n % 100;
  return `${n}${tail >= 11 && tail <= 13 ? "th" : ({ 1: "st", 2: "nd", 3: "rd" }[n % 10] || "th")}`;
}
export function parseTermKey(key: string) {
  const match = /^(\d{4}-\d{4})-(First Term|Second Term|Third Term)$/.exec(key);
  if (!match) throw new Error("Invalid academic term.");
  termKey(match[1], match[2]);
  return { year: match[1], term: match[2] };
}
export function newestTerm(keys: string[]) {
  return keys.filter(k => { try { parseTermKey(k); return true; } catch { return false; } })
    .sort((a, b) => {
      const x = parseTermKey(a), y = parseTermKey(b), terms = ["First Term", "Second Term", "Third Term"];
      return y.year.localeCompare(x.year) || terms.indexOf(y.term) - terms.indexOf(x.term);
    })[0];
}
export function summarizeScores(scores: ScoreRow[]) {
  const total = Math.round(scores.reduce((sum, s) => sum + s.total, 0) * 100) / 100;
  const average = scores.length ? Math.round(total / scores.length * 100) / 100 : 0;
  return { total, average, overallGrade: getGrade(average) };
}
export function buildReport(studentId: string, key: string, result: Record<string, unknown>, student: Record<string, unknown>, fallback: { className?: string; teacherName?: string }, provisional?: { rank: number; totalStudents: number }): ReportData {
  const { year, term } = parseTermKey(key);
  const scores = validateScores(result.scores);
  const published = result.published === true;
  const rank = published ? Number(result.position) || 0 : provisional?.rank || 0;
  const totalStudents = published ? Number(result.totalStudents) || 0 : provisional?.totalStudents || 0;
  const value = (v: unknown) => typeof v === "string" ? v : "";
  return {
    studentId, termKey: key, year, term, scores, published, rank, totalStudents,
    studentName: value(student.name) || [student.firstName, student.lastName].filter(Boolean).join(" ") || "Unknown Student",
    parentEmail: value(student.parentEmail), className: value(result.className) || fallback.className || "",
    teacherName: value(result.teacherName) || fallback.teacherName || "",
    remark: value(result.remark), promotionStatus: value(result.promotionStatus), termEndDate: value(result.termEndDate) || null,
    position: rank ? ordinal(rank) : "", ...summarizeScores(scores),
  };
}
