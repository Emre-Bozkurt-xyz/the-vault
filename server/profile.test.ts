import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockRedirect, mockRequireActiveUser, mockSelectLimit, mockUpdateWhere } =
  vi.hoisted(() => ({
    mockRedirect: vi.fn((url: string): never => {
      throw new Error(`NEXT_REDIRECT:${url}`);
    }),
    mockRequireActiveUser: vi.fn(),
    mockSelectLimit: vi.fn(),
    mockUpdateWhere: vi.fn(),
  }));

vi.mock("next/navigation", () => ({
  redirect: mockRedirect,
}));

vi.mock("@/server/authz", () => ({
  requireActiveUser: mockRequireActiveUser,
}));

vi.mock("@/db", () => ({
  db: {
    select: () => ({
      from: () => ({
        where: () => ({
          limit: mockSelectLimit,
        }),
      }),
    }),
    update: () => ({
      set: () => ({
        where: mockUpdateWhere,
      }),
    }),
  },
}));

import { dynamic as dashboardDynamic } from "@/app/dashboard/page";
import { completeProfileAction } from "@/server/profile";

function profileForm(username: string, nickname: string) {
  const form = new FormData();
  form.set("username", username);
  form.set("nickname", nickname);
  return form;
}

describe("completeProfileAction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockRequireActiveUser.mockResolvedValue({
      id: "user-1",
      username: null,
      nickname: null,
      profileCompletedAt: null,
    });
    mockSelectLimit.mockResolvedValue([]);
    mockUpdateWhere.mockResolvedValue(undefined);
  });

  it("redirects straight to /workspace after saving the profile", async () => {
    await expect(
      completeProfileAction(profileForm("new_user", "New User")),
    ).rejects.toThrow("NEXT_REDIRECT:/workspace");

    expect(mockUpdateWhere).toHaveBeenCalledTimes(1);
    expect(mockRedirect).toHaveBeenCalledWith("/workspace");
  });

  it("redirects back with invalid-input instead of throwing on bad input", async () => {
    await expect(
      completeProfileAction(profileForm("ab", "   ")),
    ).rejects.toThrow("NEXT_REDIRECT:/onboarding?error=invalid-input");

    expect(mockUpdateWhere).not.toHaveBeenCalled();
  });

  it("redirects back with username-taken when another account owns the handle", async () => {
    mockSelectLimit.mockResolvedValueOnce([{ id: "user-2" }]);

    await expect(
      completeProfileAction(profileForm("taken_name", "New User")),
    ).rejects.toThrow("NEXT_REDIRECT:/onboarding?error=username-taken");

    expect(mockUpdateWhere).not.toHaveBeenCalled();
  });
});

describe("app/dashboard/page", () => {
  it("stays force-dynamic so production RSC responses never carry a cached location header", () => {
    expect(dashboardDynamic).toBe("force-dynamic");
  });
});
