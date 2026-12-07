"use client";
import Breadcrumbs from "@/components/Breadcrumbs";
import Navbar from "@/components/Navbar";
import PageTransition from "@/components/PageTransition";
import { SkeletonDashboard } from "@/components/Skeleton";
import { useAuth } from "@/context/AuthContext";
import { usePageTitle } from "@/hooks/usePageTitle";
import { ACADEMIC_YEARS } from "@/lib/academicYears";
import { completeClientLogout } from "@/lib/completeLogout";
import { db } from "@/lib/firebase";
import { loadClassSummary } from "@/lib/reportClient";
import { newestTerm, parseTermKey } from "@/lib/reportData";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  collection,
  getDocs
} from "firebase/firestore";
import { motion } from "framer-motion";
import {
  Award,
  BookOpen,
  Calendar,
  ChevronRight,
  Clock,
  Eye,
  FileCheck,
  GraduationCap,
  PenSquare,
  Printer,
  RefreshCw,
  TrendingDown,
  TrendingUp,
  UserPlus,
  Users
} from "lucide-react";
import Link from "next/link";
import { useState } from "react";

const TERMS = ["First Term", "Second Term", "Third Term"];

interface ClassSummary {
  totalStudents: number;
  resultsUploaded: number;
  classAverage: number;
  highest: number;
  lowest: number;
}

const cardVariants = {
  hidden: { opacity: 0, y: 12 },
  show: (i: number) => ({
    opacity: 1,
    y: 0,
    transition: { delay: i * 0.08, duration: 0.4, ease: [0.23, 1, 0.32, 1] as [number, number, number, number] },
  }),
};

export default function TeacherDashboard() {
  const queryClient = useQueryClient();
  usePageTitle("Teacher Dashboard");
  const { user, loading: authLoading } = useAuth();
  const [yearChoice, setSelectedYear] = useState<string | null>(null);
  const [termChoice, setSelectedTerm] = useState<string | null>(null);
  const { data: latestKey, isError: latestError, isLoading: latestLoading } = useQuery({
    queryKey: ["teacher-latest-term", user?.uid], enabled: Boolean(user), staleTime: 0,
    queryFn: async () => { const snap = await getDocs(collection(db, "teachers", user!.uid, "subjects")); return newestTerm(snap.docs.map(d => d.id)) || null; },
  });
  const latest = latestKey ? parseTermKey(latestKey) : null;
  const selectedYear = yearChoice ?? latest?.year ?? "";
  const selectedTerm = termChoice ?? latest?.term ?? "";
  const termKey = selectedYear && selectedTerm ? `${selectedYear}-${selectedTerm}` : "";
  const { data: summary, isLoading: loading, isFetching, isError, refetch: fetchSummary } = useQuery<ClassSummary>({
    queryKey: ["teacher-summary", user?.uid, termKey], enabled: Boolean(user && termKey), staleTime: 0,
    queryFn: () => loadClassSummary(user!.uid, termKey),
  });
  const refreshing = isFetching && !loading;
  const errorMsg = !authLoading && !user ? "Your session could not be fully verified. Please log out and log in again." : isError || latestError ? "Failed to load dashboard data. Please check your connection." : null;

  if (authLoading || loading || latestLoading)
    return (
      <div className="min-h-screen bg-slate-50">
        <Navbar role="teacher" />
        <main className="max-w-5xl mx-auto px-6 py-12">
          <SkeletonDashboard />
        </main>
      </div>
    );

  if (errorMsg)
    return (
      <div className="min-h-screen bg-slate-50">
        <Navbar role="teacher" />
        <main className="max-w-4xl mx-auto px-6 py-12">
          <div className="bg-red-50 text-red-600 p-8 rounded-[32px] border border-red-100 flex flex-col items-center justify-center text-center shadow-xl shadow-red-100/50">
            <p className="mb-6 font-medium">{errorMsg}</p>
            <button
              onClick={() => completeClientLogout(queryClient)}
              className="bg-red-600 text-white px-6 py-3 rounded-2xl shadow-lg hover:bg-red-700 transition-all font-bold"
            >
              Force Log Out
            </button>
          </div>
        </main>
      </div>
    );

  const statCards = [
    {
      label: "Total Students",
      value: summary?.totalStudents ?? 0,
      color: "text-slate-900",
      icon: Users,
      bg: "bg-blue-50",
      iconColor: "text-blue-600",
    },
    {
      label: "Results Uploaded",
      value: summary?.resultsUploaded ?? 0,
      color: "text-amber-600",
      icon: FileCheck,
      bg: "bg-amber-50",
      iconColor: "text-amber-600",
    },
    {
      label: "Pending",
      value: (summary?.totalStudents ?? 0) - (summary?.resultsUploaded ?? 0),
      color: "text-slate-900",
      icon: Clock,
      bg: "bg-slate-100",
      iconColor: "text-slate-600",
    },
    {
      label: "Class Average",
      value: `${summary?.classAverage ?? 0}%`,
      color: "text-emerald-600",
      icon: TrendingUp,
      bg: "bg-emerald-50",
      iconColor: "text-emerald-600",
    },
    {
      label: "Highest Avg",
      value: `${summary?.highest ?? 0}%`,
      color: "text-blue-600",
      icon: Award,
      bg: "bg-indigo-50",
      iconColor: "text-indigo-600",
    },
    {
      label: "Lowest Avg",
      value: `${summary?.lowest ?? 0}%`,
      color: "text-rose-500",
      icon: TrendingDown,
      bg: "bg-rose-50",
      iconColor: "text-rose-500",
    },
  ];

  const quickActions = [
    {
      href: "/teacher/students",
      icon: UserPlus,
      label: "Manage Students",
      desc: "Add or remove students",
      color: "text-slate-600",
      bg: "bg-slate-100",
    },
    {
      href: "/teacher/results",
      icon: PenSquare,
      label: "Enter Results",
      desc: "Score entry and term selection",
      color: "text-slate-600",
      bg: "bg-slate-100",
    },
    {
      href: "/teacher/preview",
      icon: Eye,
      label: "Preview & Export",
      desc: "Review, edit and export results",
      color: "text-slate-600",
      bg: "bg-slate-100",
    },
    {
      href: "/teacher/print",
      icon: Printer,
      label: "Print Results",
      desc: "Generate individual result sheets",
      color: "text-slate-600",
      bg: "bg-slate-100",
    },
  ];

  return (
    <PageTransition>
      <div className="min-h-screen bg-slate-50 relative overflow-hidden">
        {/* Ambient background decoration */}
        <div className="absolute top-0 right-0 w-[50%] h-[50%] bg-amber-100/30 rounded-full blur-[120px] -z-10" />
        <div className="absolute bottom-0 left-0 w-[40%] h-[40%] bg-purple-100/30 rounded-full blur-[120px] -z-10" />

        <Navbar role="teacher" />

        <main className="max-w-5xl mx-auto px-6 py-12 relative z-10">
          <Breadcrumbs />

          {/* Year + Term selectors */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6 mb-8">
            <div className="bg-white/80 backdrop-blur-md p-6 rounded-[24px] border border-white shadow-xl shadow-slate-200/30">
              <label className="flex items-center gap-2 text-sm font-bold text-slate-700 mb-3">
                <Calendar className="w-4 h-4 text-blue-600" /> Academic Year
              </label>
              <select
                value={selectedYear}
                onChange={(e) => {
                  setSelectedYear(e.target.value);
                }}
                className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-3 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/20 transition-all font-medium"
              >
                <option value="">-- Select Year --</option>
                {ACADEMIC_YEARS.map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </select>
            </div>
            <div className="bg-white/80 backdrop-blur-md p-6 rounded-[24px] border border-white shadow-xl shadow-slate-200/30">
              <label className="flex items-center gap-2 text-sm font-bold text-slate-700 mb-3">
                <BookOpen className="w-4 h-4 text-blue-600" /> Select Term
              </label>
              <select
                value={selectedTerm}
                onChange={(e) => setSelectedTerm(e.target.value)}
                className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-3 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/20 transition-all font-medium"
              >
                <option value="">-- Select Term --</option>
                {TERMS.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <motion.div
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            className="mb-12 flex flex-col md:flex-row md:items-end justify-between gap-6"
          >
            <div>
              <div className="flex items-center gap-4 mb-2">
                <div className="p-3 bg-blue-600 rounded-2xl">
                  <GraduationCap className="w-6 h-6 text-white" />
                </div>
                <h2 className="text-2xl sm:text-3xl md:text-4xl font-extrabold text-slate-900 tracking-tight capitalize">
                  Welcome,{" "}
                  <span className="text-blue-600">
                    {user?.name?.split(" ")[0]}
                  </span>
                </h2>
              </div>
              <div className="flex items-center gap-3 mt-2 ml-12">
                  <div className="flex items-center gap-2">
                    <p className="text-slate-500 font-medium">
                      Class:{" "}
                      <span className="text-slate-900 font-bold">{user?.className || "Unassigned"}</span>
                    </p>
                  </div>
              </div>
            </div>
            <div>
              <button
                onClick={() => {

                  fetchSummary();
                }}
                disabled={loading || refreshing}
                className="flex items-center gap-2 bg-white border border-slate-200 text-slate-700 px-4 py-2.5 rounded-xl shadow-sm hover:bg-slate-50 transition-all disabled:opacity-50"
              >
                <RefreshCw
                  className={`w-4 h-4 ${refreshing ? "animate-spin" : ""}`}
                />
                Refresh Stats
              </button>
            </div>
          </motion.div>

          {!termKey ? (
            <div className="bg-white/40 backdrop-blur-sm rounded-[32px] border border-white p-20 text-center">
              <div className="w-20 h-20 bg-blue-50 rounded-3xl flex items-center justify-center mx-auto mb-6">
                <Calendar className="w-10 h-10 text-blue-400" />
              </div>
              <h3 className="text-xl font-bold text-slate-900 mb-2">
                Select a Term
              </h3>
              <p className="text-slate-500 font-medium">
                Choose an academic year and term above to view class statistics.
              </p>
            </div>
          ) : (
            <>
              {/* Stats Grid */}
              <div className="grid grid-cols-2 lg:grid-cols-3 gap-4 sm:gap-6 mb-12">
                {statCards.map((card, i) => (
                  <motion.div
                    key={card.label}
                    custom={i}
                    variants={cardVariants}
                    initial="hidden"
                    animate="show"
                    className="bg-white/70 backdrop-blur-md rounded-[20px] sm:rounded-[24px] p-4 sm:p-5 border border-white shadow-xl shadow-slate-200/40 hover:shadow-2xl hover:shadow-blue-500/5 transition-all group"
                  >
                    <div
                      className={`w-10 h-10 rounded-xl ${card.bg} ${card.iconColor} flex items-center justify-center mb-4`}
                    >
                      <card.icon className="w-5 h-5" />
                    </div>
                    <p className="text-[10px] font-bold text-slate-400 uppercase tracking-widest">
                      {card.label}
                    </p>
                    <p
                      className={`text-xl sm:text-2xl font-black mt-1 tracking-tight ${card.color}`}
                    >
                      {card.value}
                    </p>
                  </motion.div>
                ))}
              </div>

              {/* Quick Actions */}
              <h3 className="text-xl font-bold text-slate-900 mb-6 px-2">
                Quick Management
              </h3>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                {quickActions.map((action, i) => (
                  <motion.div
                    key={action.href}
                    custom={i + 6}
                    variants={cardVariants}
                    initial="hidden"
                    animate="show"
                  >
                    <Link
                      href={action.href}
                      className="group flex items-center gap-5 bg-white rounded-[32px] p-6 border border-slate-100 hover:border-blue-200 hover:shadow-2xl hover:shadow-blue-500/10 transition-all duration-300 relative overflow-hidden"
                    >
                      <div className="absolute top-0 right-0 p-6 opacity-0 group-hover:opacity-100 transition-all transform translate-x-4 group-hover:translate-x-0">
                        <ChevronRight className="w-6 h-6 text-blue-500" />
                      </div>

                      <div
                        className={`w-16 h-16 rounded-2xl flex items-center justify-center transition-colors ${action.bg} ${action.color}`}
                      >
                        <action.icon className="w-8 h-8" />
                      </div>

                      <div className="flex-1">
                        <p className="font-bold text-xl text-slate-900 group-hover:text-blue-600 transition-colors">
                          {action.label}
                        </p>
                        <p className="text-sm text-slate-400 font-medium mt-1">
                          {action.desc}
                        </p>
                      </div>
                    </Link>
                  </motion.div>
                ))}
              </div>
            </>
          )}
        </main>
      </div>
    </PageTransition>
  );
}
