import { LoginForm } from "./login-form";

export default function LoginPage() {
  return (
    <main className="mx-auto grid min-h-dvh max-w-sm content-center px-4 py-10">
      <h1 className="text-2xl font-semibold tracking-tight text-brand">Policy Desk</h1>
      <p className="mb-6 mt-1 text-muted">
        Commercial policies, with every charge, payment and refund explained.
      </p>
      <LoginForm />
    </main>
  );
}
