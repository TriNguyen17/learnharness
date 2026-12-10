import { join } from "node:path";
import { LearnerProfile } from "../../shared/schemas";
import { readJson, writeJsonAtomic } from "./files";

export async function loadProfile(dir: string): Promise<LearnerProfile | null> {
  return readJson(join(dir, "profile.json"), LearnerProfile);
}

export async function saveProfile(dir: string, p: LearnerProfile): Promise<void> {
  await writeJsonAtomic(join(dir, "profile.json"), LearnerProfile.parse(p));
}
