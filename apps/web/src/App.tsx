import './styles/base.css';
import './styles/overlays.css';
import { lazy, Suspense } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider, useAuth } from './lib/auth';
import { ToastProvider } from './lib/toast';
import { PageLoader } from './components/PageLoader';
import { Snowfall } from './components/Snowfall';
import { LandingPage } from './features/landing/LandingPage';
import { AuthPage } from './features/auth/AuthPage';
import { CreatePage } from './features/create/CreatePage';
import { TreePage } from './features/tree/TreePage';
import { NotFoundPage } from './features/notfound/NotFoundPage';

const AdminPage = lazy(() => import('./features/admin/AdminPage'));

function HomeRoute() {
  const { status, user, tree } = useAuth();
  if (status === 'loading') {
    return <PageLoader label="正在点亮圣诞树…" />;
  }
  if (user) {
    return <Navigate to={tree ? `/t/${tree.shareCode}` : '/create'} replace />;
  }
  return <LandingPage />;
}

function AdminRoute() {
  return (
    <Suspense fallback={<PageLoader label="正在打开管理后台…" />}>
      <AdminPage />
    </Suspense>
  );
}

function AppRoutes() {
  return (
    <div className="app">
      <div className="app-backdrop" aria-hidden="true">
        <span className="app-backdrop__glow app-backdrop__glow--a" />
        <span className="app-backdrop__glow app-backdrop__glow--b" />
        <span className="app-backdrop__grain" />
      </div>
      <Snowfall />
      <a className="skip-link" href="#main">
        跳到主要内容
      </a>
      <div className="app-content">
        <Routes>
          <Route path="/" element={<HomeRoute />} />
          <Route path="/login" element={<AuthPage />} />
          <Route path="/create" element={<CreatePage />} />
          <Route path="/t/:shareCode" element={<TreePage />} />
          <Route path="/admin" element={<AdminRoute />} />
          <Route path="*" element={<NotFoundPage />} />
        </Routes>
      </div>
    </div>
  );
}

export default function App() {
  return (
    <ToastProvider>
      <AuthProvider>
        <AppRoutes />
      </AuthProvider>
    </ToastProvider>
  );
}
