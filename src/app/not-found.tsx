import Link from "next/link";

export default function NotFound() {
  return (
    <main className="mx-auto grid min-h-dvh max-w-sm content-center gap-4 px-4">
      <h1 className="text-2xl font-semibold tracking-tight">Page not found</h1>
      <p className="text-muted">It does not exist, or your account cannot open it.</p>
      <Link href="/" className="btn btn-primary justify-self-start">
        Go to your policies
      </Link>
    </main>
  );
}
