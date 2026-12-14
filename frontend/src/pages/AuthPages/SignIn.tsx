import PageMeta from "../../components/common/PageMeta";
import SignInForm from "../../components/auth/SignInForm";

/**
 * Simple sign-in: Powertel blue with a light power-grid drawing (pylons and lines, public/images/power-grid.svg)
 * behind one white card (logo, email, password). The drawing ships with the app, so it always loads.
 */
export default function SignIn() {
  return (
    <>
      <PageMeta title="TAIS" description="Transformer Anti Intrusion System" />
      <main
        className="flex min-h-screen items-center justify-center bg-[#007cbe] bg-cover bg-bottom bg-no-repeat px-4 py-10"
        style={{ backgroundImage: "url('/images/power-grid.svg')" }}
      >
        <SignInForm />
      </main>
    </>
  );
}
