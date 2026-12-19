import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import MosqueSwitcherDropdown from "@/components/MosqueSwitcherDropdown";
import { ALL_MOSQUES_ID } from "@/lib/mosque-context";
import type { PlatformOverviewResponse, PublicMosqueSummary } from "@/lib/types";

const MOCK_MOSQUES: PublicMosqueSummary[] = [
  {
    id: "m-khansa",
    name: "مسجد الخنساء",
    slug: "khansa",
    logoUrl: "/assets/khansa.png",
    resultsPublic: true,
    createdAt: "2026-01-01T00:00:00.000Z",
  },
  {
    id: "m-hasanain",
    name: "مسجد الحسنين",
    slug: "hasanain",
    logoUrl: "/assets/hasanain.png",
    resultsPublic: true,
    createdAt: "2026-01-02T00:00:00.000Z",
  },
  {
    id: "m-ghufran",
    name: "مسجد الغفران",
    slug: "ghufran",
    logoUrl: "/assets/ghufran.png",
    resultsPublic: false,
    createdAt: "2026-01-03T00:00:00.000Z",
  },
];

const MOCK_OVERVIEW: PlatformOverviewResponse = {
  date: "2026-12-19",
  totals: {
    mosquesCount: 3,
    studentsCount: 510,
    teachersCount: 9,
    subAdminsCount: 1,
    attendanceOnDateCount: 231,
  },
  mosques: MOCK_MOSQUES.map((m, i) => ({
    mosque: { ...m, teacherEntryEnabled: true, updatedAt: m.createdAt },
    studentsCount: [133, 220, 157][i]!,
    teachersCount: 3,
    subAdminsCount: 0,
    attendanceCountOnDate: [60, 100, 71][i]!,
    attendanceOnDate: [],
  })),
};

vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, to, ...props }: { children: ReactNode; to: string }) => (
    <a href={to} {...props}>
      {children}
    </a>
  ),
}));

vi.mock("@/lib/data", () => ({
  platformOverviewQuery: (date: string) => ({
    queryKey: ["platform-overview", date],
    queryFn: async () => MOCK_OVERVIEW,
  }),
}));

function renderWithQuery(ui: ReactNode) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
}

describe("MosqueSwitcherDropdown", () => {
  it("opens dropdown with All Mosques option, logos, and total counts", async () => {
    const onChange = vi.fn();
    renderWithQuery(
      <MosqueSwitcherDropdown mosques={MOCK_MOSQUES} value="m-khansa" onChange={onChange} />,
    );

    const trigger = screen.getByRole("button", { name: "اختيار المسجد النشط" });
    expect(trigger).toHaveTextContent("مسجد الخنساء");

    fireEvent.click(trigger);

    const dialog = screen.getByRole("dialog");
    await waitFor(() => {
      expect(within(dialog).getByText("133")).toBeInTheDocument();
      expect(within(dialog).getByText("60")).toBeInTheDocument();
    });

    expect(within(dialog).getByText("كل المساجد")).toBeInTheDocument();
    expect(within(dialog).queryByText("الطلاب الكلي")).not.toBeInTheDocument();
    expect(within(dialog).queryByText("الحضور الكلي")).not.toBeInTheDocument();
    expect(within(dialog).getByLabelText("شعارات 3 مساجد")).toBeInTheDocument();
    expect(within(dialog).getByText("مسجد الحسنين")).toBeInTheDocument();
    expect(within(dialog).getByText("مسجد الغفران")).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole("button", { name: /كل المساجد/i }));
    expect(onChange).toHaveBeenCalledWith(ALL_MOSQUES_ID);
  });

  it("displays stacked logos and totals on the trigger when All Mosques is selected", async () => {
    renderWithQuery(
      <MosqueSwitcherDropdown mosques={MOCK_MOSQUES} value={ALL_MOSQUES_ID} onChange={vi.fn()} />,
    );

    const trigger = screen.getByRole("button", { name: "اختيار المسجد النشط" });
    expect(trigger).toHaveTextContent("كل المساجد");
    expect(screen.getByLabelText("شعارات 3 مساجد")).toBeInTheDocument();

    await waitFor(() => {
      expect(trigger).toHaveTextContent("510");
      expect(trigger).toHaveTextContent("231");
    });
  });
});
