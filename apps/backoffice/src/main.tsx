import "@fontsource/nunito/400.css";
import "@fontsource/nunito/600.css";
import "@fontsource/nunito/700.css";
import "@fontsource/nunito/800.css";
import "@fontsource/rubik/500.css";
import "@fontsource/rubik/600.css";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { createBrowserRouter, RouterProvider } from "react-router";
import { AuthProvider } from "./auth";
import { AccountDetailPage } from "./pages/AccountDetail";
import { AccountsPage } from "./pages/Accounts";
import { DashboardPage } from "./pages/Dashboard";
import { Layout } from "./pages/Layout";
import { Login } from "./pages/Login";
import { OrderDetailPage } from "./pages/OrderDetail";
import { OrdersPage } from "./pages/Orders";
import { RelaysPage } from "./pages/Relays";
import { HelpPage } from "./pages/Help";
import { FoalsPage } from "./pages/Foals";
import { FrancoPage } from "./pages/Franco";
import { ReportsPage } from "./pages/Reports";
import "./styles.css";
import { DecisionsPage } from "./pages/Decisions";

const queryClient = new QueryClient({ defaultOptions: { queries: { retry: 1, staleTime: 10_000 } } });

const router = createBrowserRouter([
  { path: "/connexion", element: <Login /> },
  {
    path: "/",
    element: <Layout />,
    children: [
      { index: true, element: <DashboardPage /> },
      { path: "comptes", element: <AccountsPage /> },
      { path: "comptes/:id", element: <AccountDetailPage /> },
      { path: "signalements", element: <ReportsPage /> },
      { path: "commandes", element: <OrdersPage /> },
      { path: "commandes/:id", element: <OrderDetailPage /> },
      { path: "relais", element: <RelaysPage /> },
      { path: "depannage", element: <HelpPage /> },
      { path: "adopt-my-foal", element: <FoalsPage /> },
      { path: "franco", element: <FrancoPage /> },
      { path: "decisions", element: <DecisionsPage /> },
    ],
  },
]);

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <RouterProvider router={router} />
      </AuthProvider>
    </QueryClientProvider>
  </StrictMode>,
);
