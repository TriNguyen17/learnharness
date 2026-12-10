import { useSession } from "../useSession";

export function SessionPage({ id }: { id: string }) {
  const { session } = useSession(id);
  return <div className="px-12 py-12 text-muted">{session ? session.title : "Đang tải…"}</div>;
}
