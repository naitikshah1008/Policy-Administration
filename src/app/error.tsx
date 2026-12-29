"use client";

export default function ErrorPage() {
  return (
    <main className="mx-auto grid min-h-dvh max-w-sm content-center gap-4 px-4">
      <h1 className="text-2xl font-semibold tracking-tight">This page could not load</h1>
      <p className="text-muted">Something went wrong on our side. Your records have not changed.</p>
      <a href="/" className="btn btn-primary justify-self-start">
        Try again
      </a>
    </main>
  );
}
