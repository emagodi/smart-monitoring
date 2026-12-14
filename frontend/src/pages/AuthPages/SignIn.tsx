import PageMeta from "../../components/common/PageMeta";
import SignInForm from "../../components/auth/SignInForm";

/** Simple sign-in: a plain Powertel-blue page with one white card in the middle (logo, email, password). */
export default function SignIn() {
  return (
    <>
      <PageMeta title="TAIS" description="Transformer Anti Intrusion System" />
      <main className="flex min-h-screen items-center justify-center bg-[#007cbe] px-4 py-10">
        <SignInForm />
      </main>
    </>
  );
}
