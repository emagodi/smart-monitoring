import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Eye, EyeOff, FlaskConical } from "lucide-react";
import { useAuth } from "../../context/AuthContext";

/**
 * Test personas seeded by auth-service (DataLoader.seedTestUsers), all with password Password@123.
 * The picker shows on localhost, or anywhere when VITE_SHOW_TEST_ACCOUNTS=true at build time.
 * Build production with VITE_SHOW_TEST_ACCOUNTS=false and set app.seed.test-users=false.
 */
const TEST_PASSWORD = "Password@123";
const TEST_ACCOUNTS = [
  { email: "emagodi1@powertel.co.zw", name: "Edwin Magodi", role: "Super administrator: everything" },
  { email: "agent@powertel.co.zw", name: "Tariro Agent", role: "Contact centre agent" },
  { email: "dispatcher@powertel.co.zw", name: "Tendai Dispatcher", role: "Dispatcher" },
  { email: "supervisor@powertel.co.zw", name: "Rudo Supervisor", role: "Loss control supervisor" },
  { email: "depot.user@powertel.co.zw", name: "Farai Depot User", role: "Depot-scoped dispatcher" },
  { email: "magodi@oculus.co.zw", name: "Oqulus partner", role: "Supplier / partner portal" },
];
const showTestAccounts = (() => {
  const flag = import.meta.env.VITE_SHOW_TEST_ACCOUNTS;
  if (flag === "false") return false;
  if (flag === "true") return true;
  const host = typeof window !== "undefined" ? window.location.hostname : "";
  return host === "localhost" || host.startsWith("127.") || host === "0.0.0.0";
})();

const inputCls =
  "h-11 w-full rounded-lg border border-slate-300 bg-white px-3.5 text-sm text-slate-900 outline-none transition placeholder:text-slate-400 focus:border-[#007cbe] focus:ring-2 focus:ring-[#007cbe]/20";

/** The sign-in card: logo, a short welcome, email and password. */
export default function SignInForm() {
  const [showPassword, setShowPassword] = useState(false);
  const [remember, setRemember] = useState(false);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const { login } = useAuth();
  const navigate = useNavigate();

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError("");
    const success = await login(username.trim(), password, remember);
    if (success) {
      navigate("/", { replace: true });
    } else {
      setError("Invalid email or password. Please try again.");
    }
    setLoading(false);
  };

  return (
    <div className="w-full max-w-[440px] rounded-2xl bg-white px-8 py-9 text-slate-900 shadow-[0_24px_60px_-20px_rgba(0,0,0,0.45)] sm:px-11">
      <div className="flex flex-col items-center text-center">
        <img src="/images/powertel.png" alt="Powertel Communications" className="h-14 w-auto object-contain" />
        <h1 className="mt-6 text-[28px] font-semibold tracking-tight text-[#007cbe]">Welcome back.</h1>
        <p className="mt-1 text-[15px] text-slate-600">Log in to your account</p>
      </div>

      {error ? (
        <p role="alert" className="mt-6 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-700">
          {error}
        </p>
      ) : null}

      {showTestAccounts ? (
        <div className="mt-6 rounded-lg border border-dashed border-violet-300 bg-violet-50 px-3 py-2.5">
          <label htmlFor="test-account" className="flex items-center gap-1.5 text-xs font-semibold text-violet-700">
            <FlaskConical className="h-3.5 w-3.5" /> Test account (test environments only)
          </label>
          <select
            id="test-account"
            defaultValue=""
            onChange={(event) => {
              const account = TEST_ACCOUNTS.find((a) => a.email === event.target.value);
              if (account) {
                setUsername(account.email);
                setPassword(TEST_PASSWORD);
                setError("");
              }
            }}
            className="mt-1.5 w-full rounded-md border border-violet-200 bg-white px-2.5 py-1.5 text-sm text-slate-800 outline-none"
          >
            <option value="" disabled>
              Pick a user to sign in as…
            </option>
            {TEST_ACCOUNTS.map((a) => (
              <option key={a.email} value={a.email}>
                {a.name}: {a.role}
              </option>
            ))}
          </select>
        </div>
      ) : null}

      <form onSubmit={handleSubmit} className="mt-7 space-y-5">
        <div>
          <label htmlFor="email" className="mb-1.5 block text-sm font-medium text-[#006aa6]">
            Email
          </label>
          <input
            id="email"
            type="email"
            autoComplete="username"
            required
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            placeholder="e.g. john.doe@powertel.co.zw"
            className={inputCls}
          />
        </div>
        <div>
          <label htmlFor="password" className="mb-1.5 block text-sm font-medium text-[#006aa6]">
            Password
          </label>
          <div className="relative">
            <input
              id="password"
              type={showPassword ? "text" : "password"}
              autoComplete="current-password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Enter your password"
              className={`${inputCls} pr-11`}
            />
            <button
              type="button"
              onClick={() => setShowPassword(!showPassword)}
              aria-label={showPassword ? "Hide password" : "Show password"}
              className="absolute right-1.5 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-md text-slate-500 hover:text-slate-800"
            >
              {showPassword ? <EyeOff className="h-[18px] w-[18px]" /> : <Eye className="h-[18px] w-[18px]" />}
            </button>
          </div>
        </div>

        <label className="flex cursor-pointer items-center gap-2 text-sm text-slate-600">
          <input
            type="checkbox"
            checked={remember}
            onChange={(e) => setRemember(e.target.checked)}
            className="h-4 w-4 rounded border-slate-300 accent-[#007cbe]"
          />
          Keep me signed in
        </label>

        <button
          type="submit"
          disabled={loading}
          className="h-11 w-full rounded-lg bg-[#007cbe] text-sm font-semibold text-white transition hover:bg-[#006aa6] disabled:cursor-not-allowed disabled:opacity-70"
        >
          {loading ? "Signing in…" : "Sign In"}
        </button>
      </form>

      <div className="mt-5 text-center">
        <Link to="/reset-password" className="text-[15px] text-[#006aa6] hover:text-[#00466f] hover:underline">
          Forgot Password?
        </Link>
      </div>

      <p className="mt-8 text-center text-xs text-slate-400">
        © {new Date().getFullYear()} Powertel Communications · A subsidiary of ZESA (Private) Limited
      </p>
    </div>
  );
}
