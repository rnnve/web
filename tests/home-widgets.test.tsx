import assert from "node:assert/strict";
import { test } from "node:test";
import { createRequire } from "node:module";
import { createDocument } from "@mixmark-io/domino";
import { renderToStaticMarkup } from "react-dom/server";
import SiteSettingsProvider from "../app/components/settings/site-settings-provider";
import AgeCalculator from "../app/components/home/age-calculator";
import Home from "../app/home";
import { BIRTH_DATE } from "../app/lib/birthday";
import PortfolioNavbar from "../app/components/layout/portfolio-navbar";
import { PathnameContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime";
import usePortfolioStatus from "../app/hooks/use-portfolio-status";
import type { DiscordProfile } from "../app/lib/status-types";

const { mock } = createRequire(import.meta.url)("bun:test");

test("the age is calculated in the first render", () => {
  const document = createDocument(
    renderToStaticMarkup(<AgeCalculator birthDate={BIRTH_DATE} />),
  );
  const integer = document.querySelector(
    ".age-calculator__integer",
  )?.textContent;
  const precise = document.querySelector(
    "[data-slot='sliding-number'] .sr-only",
  )?.textContent;
  assert.match(integer ?? "", /^[1-9]\d*$/);
  assert.match(precise ?? "", /^[1-9]\d*\.\d{10}$/);
  assert.equal(precise?.split(".")[0], integer);
});

test("the first age render uses the server timestamp rather than the client clock", () => {
  const document = createDocument(
    renderToStaticMarkup(
      <AgeCalculator
        birthDate="2000-01-01T00:00:00Z"
        initialNow={Date.UTC(2020, 0, 1)}
      />,
    ),
  );
  assert.equal(
    document.querySelector(".age-calculator__integer")?.textContent,
    "20",
  );
  assert.equal(
    document.querySelector("[data-slot='sliding-number'] .sr-only")
      ?.textContent,
    "20.0000000000",
  );
});

test("home removes duplicate social actions and shows Discord display name above username", (context) => {
  const original = usePortfolioStatus;
  let discord: DiscordProfile = {
    username: "handle",
    displayName: "Display Name",
    globalName: "Global Name",
  };
  mock.module("../app/hooks/use-portfolio-status", () => ({
    default: () => ({ discord }),
  }));
  context.after(() =>
    mock.module("../app/hooks/use-portfolio-status", () => ({
      default: original,
    })),
  );
  const page = () =>
    createDocument(
      renderToStaticMarkup(
        <SiteSettingsProvider>
          <Home />
        </SiteSettingsProvider>,
      ),
    );
  const document = page();
  assert.doesNotMatch(document.querySelector("main")!.textContent!, /Hey, I’m/);
  assert.ok(!document.querySelector('[aria-label="Find me online"]'));
  assert.ok(!document.querySelector('a[href="https://github.com/rnnve"]'));
  assert.ok(!document.querySelector('a[href^="https://discord.com/users/"]'));
  const profile = document.querySelector('[aria-label="Discord profile"]')!;
  const about = document.querySelector("article")!;
  assert.equal(about.nextElementSibling?.firstElementChild, profile);

  const name = document.querySelector('[aria-label="Discord profile"] strong')!;
  assert.equal(name.textContent, "Display Name");
  assert.equal(name.nextElementSibling?.textContent, "@handle");
  const navigation = createDocument(
    renderToStaticMarkup(
      <PathnameContext.Provider value="/">
        <SiteSettingsProvider>
          <PortfolioNavbar />
        </SiteSettingsProvider>
      </PathnameContext.Provider>,
    ),
  );
  assert.equal(
    navigation.querySelector('[aria-label="Social links"]')?.parentElement
      ?.parentElement?.tagName,
    "HEADER",
  );
  discord = { username: "handle", globalName: "Global Name" };
  assert.equal(
    page().querySelector('[aria-label="Discord profile"] strong')?.textContent,
    "Global Name",
  );
  discord = { username: "handle" };
  assert.equal(
    page().querySelector('[aria-label="Discord profile"] strong')?.textContent,
    "handle",
  );
});
