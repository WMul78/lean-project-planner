import HoursPlanner from "@/app/(app)/hours/HoursPlanner";

export default async function ProjectHoursPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <HoursPlanner key={id} projectId={id} />;
}
