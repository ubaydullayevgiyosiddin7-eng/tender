import { lazy, StrictMode, Suspense } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Route, Routes } from "react-router";
import "./index.css";
import { RoleProvider } from "./context/RoleContext";
import { Layout } from "./components/Layout";
import Home from "./pages/Home";
import Queue from "./pages/Queue";
import { NotFound } from "./pages/Placeholders";
import GroupsPage from "./pages/Groups";
import GroupPage from "./pages/Group";
import TahlilPage from "./pages/Tahlil";
import DemoRegistry from "./pages/DemoRegistry";
import LotPage from "./pages/Lot";

// Tarmoq (react-force-graph) is heavy: load it only when the inspector opens /tarmoq.
const TarmoqPage = lazy(() => import("./pages/Tarmoq"));
const lazyFallback = <div className="skeleton mx-auto mt-2 h-[480px] max-w-[1480px] !rounded-[22px]" aria-busy="true" />;

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <RoleProvider>
      <BrowserRouter>
        <Routes>
          <Route element={<Layout />}>
            <Route index element={<Home />} />
            <Route path="navbat" element={<Queue />} />
            <Route path="lot/:lotId" element={<LotPage />} />
            <Route path="guruhlar" element={<GroupsPage />} />
            <Route path="tarmoq" element={<Suspense fallback={lazyFallback}><TarmoqPage /></Suspense>} />
            <Route path="tahlil" element={<TahlilPage />} />
            <Route path="demo/registry" element={<DemoRegistry />} />
            <Route path="guruh/:groupId" element={<GroupPage />} />
            <Route path="*" element={<NotFound />} />
          </Route>
        </Routes>
      </BrowserRouter>
    </RoleProvider>
  </StrictMode>,
);
