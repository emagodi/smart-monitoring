import PageMeta from "../../components/common/PageMeta";
import SignInForm from "../../components/auth/SignInForm";

/**
 * Simple sign-in: the power-grid photo (public/images/zesa-grid.jpg) under a light Powertel-blue tint,
 * with one white card in the middle. The pylon drawing (power-grid.svg) shows if the photo can't load.
 */
export default function SignIn() {
  return (
    <>
      <PageMeta title="TAIS" description="Transformer Anti Intrusion System" />
      <main
        className="flex min-h-screen items-center justify-center bg-[#007cbe] px-4 py-10"
        style={{
          backgroundImage:
            "linear-gradient(rgba(0, 124, 190, 0.25), rgba(0, 58, 90, 0.45)), url('/images/zesa-grid.jpg'), url('/images/power-grid.svg')",
          backgroundSize: "cover, cover, cover",
          backgroundPosition: "center, center, center bottom",
          backgroundRepeat: "no-repeat",
        }}
      >
        <SignInForm />
      </main>
    </>
  );
}
