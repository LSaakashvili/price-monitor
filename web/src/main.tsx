import "@fontsource-variable/onest";
import "@fontsource-variable/jetbrains-mono";
import "./styles.css";

import { QueryClientProvider } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { createBrowserRouter, Link } from "react-router";
import { RouterProvider } from "react-router/dom";
import { Layout } from "./components/Layout";
import { Empty } from "./components/ui";
import { queryClient } from "./lib/api";
import { LiveProvider } from "./lib/live";
import { Toaster } from "./lib/toast";
import { Alerts } from "./pages/Alerts";
import { Overview } from "./pages/Overview";
import { Product } from "./pages/Product";
import { Products } from "./pages/Products";
import { Runs } from "./pages/Runs";
import { Settings } from "./pages/Settings";
import { Stores } from "./pages/Stores";

const router = createBrowserRouter([
  {
    element: <Layout />,
    children: [
      { path: "/", element: <Overview /> },
      { path: "/products", element: <Products /> },
      { path: "/products/:key", element: <Product /> },
      { path: "/alerts", element: <Alerts /> },
      { path: "/runs", element: <Runs /> },
      { path: "/runs/:id", element: <Runs /> },
      { path: "/stores", element: <Stores /> },
      { path: "/settings", element: <Settings /> },
      {
        path: "*",
        element: (
          <Empty
            title="Page not found"
            body="This address doesn't lead anywhere."
            action={
              <Link to="/" className="text-[13px] text-accent hover:underline">
                Back to the overview
              </Link>
            }
          />
        ),
      },
    ],
  },
]);

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <LiveProvider>
        <RouterProvider router={router} />
        <Toaster />
      </LiveProvider>
    </QueryClientProvider>
  </StrictMode>,
);
