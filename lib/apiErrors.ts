import { NextResponse } from "next/server";
import { RequestError } from "./policies";

export function apiError(error: unknown) {
  if (error instanceof RequestError) return NextResponse.json({ error: error.message }, { status: error.status });
  if (error instanceof SyntaxError) return NextResponse.json({ error: "Invalid JSON." }, { status: 400 });
  console.error("API operation failed:", error);
  return NextResponse.json({ error: "The operation could not be completed. Please try again." }, { status: 500 });
}
