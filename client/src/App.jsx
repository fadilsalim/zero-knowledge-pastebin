import { Link, Route, Routes } from 'react-router';
import Navbar from './components/Navbar.jsx';
import CreatePaste from './pages/CreatePaste.jsx';
import ViewPaste from './pages/ViewPaste.jsx';

function NotFound() {
  return (
    <main className="mx-auto max-w-lg px-4 py-16 text-center sm:px-6">
      <p className="font-mono text-sm text-emerald-400">404</p>
      <h1 className="mt-2 text-2xl font-semibold text-slate-100">Page not found</h1>
      <p className="mt-2 text-sm text-slate-400">
        The page you are looking for does not exist.
      </p>
      <Link
        to="/"
        className="mt-6 inline-block rounded-xl bg-emerald-600 px-5 py-2.5 text-sm font-medium text-white transition hover:bg-emerald-500"
      >
        Create New Paste
      </Link>
    </main>
  );
}

export default function App() {
  return (
    <div className="min-h-screen bg-[#090d16] text-slate-100">
      <Navbar />
      <Routes>
        <Route path="/" element={<CreatePaste />} />
        <Route path="/p/:id" element={<ViewPaste />} />
        <Route path="*" element={<NotFound />} />
      </Routes>
    </div>
  );
}
