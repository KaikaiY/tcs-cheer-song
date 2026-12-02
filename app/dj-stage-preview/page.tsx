import { notFound } from "next/navigation";
import { showDevelopmentControls } from "@/lib/development-controls";
import Preview from "./preview";

export default function DjStagePreviewPage() {
  if (!showDevelopmentControls) notFound();
  return <Preview />;
}
