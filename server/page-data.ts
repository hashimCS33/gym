import "server-only";
import { notFound } from "next/navigation";
import { AppError } from "./errors";

/** For Server Components: a data-layer 404 (missing or out-of-scope record) renders the not-found page. */
export async function orNotFound<T>(load: Promise<T>): Promise<T> {
  try {
    return await load;
  } catch (error) {
    if (error instanceof AppError && error.status === 404) notFound();
    throw error;
  }
}
