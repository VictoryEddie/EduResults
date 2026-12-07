import { collection, doc, getDoc, getDocs } from "firebase/firestore";
import { db } from "./firebase";
import { buildReport, summarizeScores } from "./reportData";
import { rankResults, validateScores } from "./results";

export async function loadClassSummary(teacherId: string, key: string) {
  const students = await getDocs(collection(db, "teachers", teacherId, "students"));
  const results = await Promise.all(students.docs.map(s => getDoc(doc(db, "results", s.id, "terms", key))));
  const averages = results.filter(r => r.exists()).map(r => summarizeScores(validateScores(r.data()!.scores)).average);
  return { totalStudents: students.size, resultsUploaded: averages.length,
    classAverage: averages.length ? Math.round(averages.reduce((sum, a) => sum + a, 0) / averages.length) : 0,
    highest: averages.length ? Math.round(Math.max(...averages)) : 0, lowest: averages.length ? Math.round(Math.min(...averages)) : 0,
  };
}

export async function loadTeacherReports(teacherId: string, key: string) {
  const [teacher, students] = await Promise.all([getDoc(doc(db, "teachers", teacherId)), getDocs(collection(db, "teachers", teacherId, "students"))]);
  const snapshots = await Promise.all(students.docs.map(s => getDoc(doc(db, "results", s.id, "terms", key))));
  const entries = snapshots.flatMap((r, i) => r.exists() ? [{ id: students.docs[i].id, scores: r.data().scores }] : []);
  const ranks = rankResults(entries);
  return snapshots.flatMap((r, i) => r.exists() ? [buildReport(students.docs[i].id, key, r.data(), students.docs[i].data(), { className: teacher.data()?.className, teacherName: teacher.data()?.name }, { rank: ranks.get(students.docs[i].id) || 0, totalStudents: students.size })] : []);
}

export async function loadParentReport(studentId: string, key: string) {
  try {
    const snapshot = await getDoc(doc(db, "results", studentId, "terms", key));
    if (!snapshot.exists() || snapshot.data().published !== true) return null;
    const result = snapshot.data();
    const owner = result.ownerTeacherId || result.teacherId;
    if (!owner) return null;
    const student = await getDoc(doc(db, "teachers", owner, "students", studentId));
    if (!student.exists()) return null;
    let teacherName = result.teacherName || "";
    if (!teacherName && result.teacherId) {
      const teacher = await getDoc(doc(db, "teachers", result.teacherId));
      teacherName = teacher.data()?.name || "";
    }
    return buildReport(studentId, key, result, student.data(), { teacherName });
  } catch (error) {
    // Missing, draft, and unrelated records share one safe empty state. Do not
    // retry a permission denial as if it were a transient network failure.
    if ((error as { code?: string }).code === "permission-denied") return null;
    throw error;
  }
}
