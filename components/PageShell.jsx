"use client";

import { useEffect, useState } from "react";
import Preloader from "@/components/Preloader";

export default function PageShell() {
  const [done, setDone] = useState(false);
  const [heroReady, setHeroReady] = useState(false);

  useEffect(() => {
    const handleHeroReady = () => setHeroReady(true);
    window.addEventListener("hero:ready", handleHeroReady, { once: true });

    return () => window.removeEventListener("hero:ready", handleHeroReady);
  }, []);

  if (done) return null;
  return <Preloader heroReady={heroReady} onComplete={() => setDone(true)} />;
}
