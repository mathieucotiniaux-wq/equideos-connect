import { describe, expect, it } from "vitest";
import * as fc from "fast-check";
import {
  allowedFoalActions,
  checkFoalText,
  foalDenyReason,
  type FoalActionContext,
  ACTION_RULES,
  RELAY_ALLOWED_TRANSITIONS,
  allowedRelayActions,
  isRelayFinal,
  relayDenyReason,
  GROUP_ORDER_ACTIONS,
  GROUP_ORDER_STATUSES,
  PARTICIPATION_STATUSES,
  allowedActions,
  canDo,
  denyReason,
  type ActionContext,
  type GroupOrderAction,
  type GroupOrderStatus,
  allowedHelpActions,
  checkHelpText,
  foalBlockedMessage,
  helpBlockedMessage,
  createHelpBody,
  formatQuantity,
  helpDenyReason,
  isAllowedHelpTransition,
  type HelpActionContext,
} from "./index";
import { EC_ALPHABET, generateEcCode, isValidEcCode, normalizeEcCode } from "./ec-code";
import { addDaysYmd, daysBetweenYmd, endOfParisDay, parisYmd } from "./dates";
import { formatEuros, parseEurosInput } from "./money";

const base: ActionContext = {
  orderStatus: "seeking",
  deadlinePassed: false,
  isInitiator: false,
  isReceiver: false,
  myParticipation: null,
  activeCount: 3,
  hasPendingExtension: false,
  hasVotedExtension: false,
  hasPendingProposalForMe: false,
};

/**
 * Tableau de référence : pour chaque action, les états de commande où elle peut être permise.
 * Si la machine à états change, ce tableau doit changer aussi (c'est voulu).
 */
const EXPECTED_STATES: Record<GroupOrderAction, GroupOrderStatus[]> = {
  edit_draft: ["draft"],
  publish: ["draft"],
  edit_description: ["draft", "seeking", "franco_reached"],
  cancel_order: ["draft", "seeking", "franco_reached", "ordering"],
  advance_deadline: ["seeking", "franco_reached"],
  propose_extension: ["seeking", "franco_reached"],
  vote_extension: ["seeking", "franco_reached"],
  propose_role: ["seeking", "franco_reached"],
  answer_role_proposal: ["seeking", "franco_reached"],
  declare_delivered: ["completed"],
  terminate: ["delivered"],
  join: ["seeking", "franco_reached"],
  edit_estimate: ["seeking", "franco_reached"],
  withdraw: ["seeking", "franco_reached"],
  declare_placed: ["seeking", "franco_reached", "ordering"],
  declare_paid: ["seeking", "franco_reached", "ordering"],
  cancel_my_order: ["seeking", "franco_reached", "ordering"],
};

describe("machine à états", () => {
  it("couvre toutes les actions", () => {
    expect(Object.keys(ACTION_RULES).sort()).toEqual([...GROUP_ORDER_ACTIONS].sort());
  });

  it("n'accepte chaque action que dans les états prévus, quel que soit le reste du contexte", () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...GROUP_ORDER_ACTIONS),
        fc.record({
          orderStatus: fc.constantFrom(...GROUP_ORDER_STATUSES),
          deadlinePassed: fc.boolean(),
          isInitiator: fc.boolean(),
          isReceiver: fc.boolean(),
          myParticipation: fc.constantFrom(null, ...PARTICIPATION_STATUSES),
          activeCount: fc.integer({ min: 1, max: 10 }),
          hasPendingExtension: fc.boolean(),
          hasVotedExtension: fc.boolean(),
          hasPendingProposalForMe: fc.boolean(),
        }),
        (action, ctx) => {
          if (canDo(action, ctx)) expect(EXPECTED_STATES[action]).toContain(ctx.orderStatus);
        },
      ),
      { numRuns: 20_000 },
    );
  });

  it("chaque action est possible dans au moins un contexte de chacun de ses états", () => {
    for (const action of GROUP_ORDER_ACTIONS) {
      for (const status of EXPECTED_STATES[action]) {
        let found = false;
        for (const isInitiator of [true, false])
          for (const isReceiver of [true, false])
            for (const myParticipation of [null, ...PARTICIPATION_STATUSES])
              for (const activeCount of [1, 3])
                for (const hasPendingExtension of [true, false])
                  for (const hasPendingProposalForMe of [true, false]) {
                    const ctx = { ...base, orderStatus: status, isInitiator, isReceiver, myParticipation, activeCount, hasPendingExtension, hasPendingProposalForMe };
                    if (canDo(action, ctx)) found = true;
                  }
        expect(found, `${action} en ${status}`).toBe(true);
      }
    }
  });

  it("refuse les actions d'inscription après la date limite", () => {
    const ctx = { ...base, deadlinePassed: true, myParticipation: "interested" as const };
    expect(denyReason("join", { ...ctx, myParticipation: null })).toBe("DEADLINE_PASSED");
    expect(denyReason("edit_estimate", ctx)).toBe("DEADLINE_PASSED");
    expect(denyReason("withdraw", ctx)).toBe("DEADLINE_PASSED");
    expect(canDo("declare_placed", ctx)).toBe(true);
  });

  it("l'initiateur ne peut ni rejoindre ni se retirer", () => {
    const ctx = { ...base, isInitiator: true, myParticipation: "interested" as const };
    expect(canDo("withdraw", ctx)).toBe(false);
    expect(canDo("join", ctx)).toBe(false);
  });

  it("un participant passé peut déclarer réglé ou annuler, pas se retirer", () => {
    const ctx = { ...base, myParticipation: "placed" as const };
    expect(allowedActions(ctx)).toEqual(expect.arrayContaining(["declare_paid", "cancel_my_order"]));
    expect(canDo("withdraw", ctx)).toBe(false);
    expect(canDo("cancel_my_order", { ...ctx, myParticipation: "paid" })).toBe(false);
  });

  it("avancer la date limite exige d'être seul", () => {
    const ctx = { ...base, isInitiator: true, myParticipation: "interested" as const };
    expect(canDo("advance_deadline", { ...ctx, activeCount: 1 })).toBe(true);
    expect(canDo("advance_deadline", { ...ctx, activeCount: 2 })).toBe(false);
  });

  it("un participant retiré peut rejoindre à nouveau", () => {
    expect(canDo("join", { ...base, myParticipation: "withdrawn" })).toBe(true);
    expect(canDo("join", { ...base, myParticipation: "cancelled" })).toBe(false);
  });
});

describe("identifiant EC", () => {
  it("a 32 symboles sans O, 0, I ni 1", () => {
    expect(EC_ALPHABET).toHaveLength(32);
    expect(EC_ALPHABET).not.toMatch(/[O0I1]/);
  });
  it("génère des codes valides", () => {
    for (let i = 0; i < 1000; i++) expect(isValidEcCode(generateEcCode())).toBe(true);
  });
  it("normalise la saisie", () => {
    expect(normalizeEcCode("ec 7k4p2q")).toBe("EC-7K4P2Q");
    expect(normalizeEcCode("EC-7K4P20")).toBeNull();
  });
});

describe("dates à l'heure de Paris", () => {
  it("place la date limite en fin de journée, hiver comme été", () => {
    expect(endOfParisDay("2027-01-12").toISOString()).toBe("2027-01-12T22:59:59.999Z");
    expect(endOfParisDay("2027-07-12").toISOString()).toBe("2027-07-12T21:59:59.999Z");
    expect(endOfParisDay("2027-03-28").toISOString()).toBe("2027-03-28T21:59:59.999Z"); // passage à l'heure d'été
  });
  it("donne le jour parisien d'un instant", () => {
    expect(parisYmd(new Date("2027-01-12T23:30:00Z"))).toBe("2027-01-13");
  });
  it("compte les jours", () => {
    expect(addDaysYmd("2026-12-30", 3)).toBe("2027-01-02");
    expect(daysBetweenYmd("2026-12-17", "2027-01-12")).toBe(26);
  });
});

describe("montants", () => {
  it("formate et lit les euros", () => {
    expect(formatEuros(28500)).toBe("285 €");
    expect(formatEuros(12050)).toBe("120,50 €");
    expect(parseEurosInput("120,50")).toBe(12050);
    expect(parseEurosInput("abc")).toBeNull();
  });
});

describe("machine à états de Trouver un relais", () => {
  const base = { status: "responses_received" as const, isInitiator: false, myResponse: null, started: false, ended: false, contestOpen: false };
  it("l'initiateur ne répond pas à sa propre demande ; un candidat ne retient personne", () => {
    expect(allowedRelayActions({ ...base, isInitiator: true })).not.toContain("respond");
    expect(allowedRelayActions(base)).toEqual(["respond"]);
  });
  it("« Réalisée » seulement après le début du premier créneau ; désistement seulement avant la fin", () => {
    expect(relayDenyReason("declare_done", { ...base, status: "confirmed", isInitiator: true })).toBe("NOT_STARTED");
    expect(relayDenyReason("declare_done", { ...base, status: "confirmed", isInitiator: true, started: true })).toBeNull();
    expect(relayDenyReason("back_out", { ...base, status: "confirmed", myResponse: "confirmed", ended: true })).toBe("ENDED");
  });
  it("un candidat désisté ne peut pas répondre de nouveau ; un candidat retiré si", () => {
    expect(relayDenyReason("respond", { ...base, myResponse: "backed_out" })).toBe("RESPONSE_STATE");
    expect(relayDenyReason("respond", { ...base, myResponse: "withdrawn" })).toBeNull();
  });
  it("aucun passage ne sort d'un état final", () => {
    for (const [from] of RELAY_ALLOWED_TRANSITIONS) expect(isRelayFinal(from)).toBe(false);
  });
});

describe("Se dépanner", () => {
  const ctx = (over: Partial<HelpActionContext> = {}): HelpActionContext => ({
    status: "open",
    kind: "offer",
    isInitiator: false,
    myResponse: null,
    retainedCount: 0,
    extended: false,
    ...over,
  });

  it("explique le refus avec le mot tel qu'on l'écrit, la raison et quoi faire", () => {
    const m = helpBlockedMessage(checkHelpText("Médicament et seringue").blocked);
    expect(m).toContain("« seringue », « médicament » ne peuvent pas");
    expect(m).toContain("ordonnance");
    expect(m).toContain("matériel d'injection");
    expect(m).toContain("Retirez ces mots");
    expect(helpBlockedMessage(["poney a vendre"])).toContain("n'échange pas d'animaux");
    expect(foalBlockedMessage(checkFoalText("Jument à vendre, prix 500 €"))).toContain("« à vendre », « prix », « € »");
  });

  it("repère les mots bloquants et à vérifier, sans accents ni majuscules", () => {
    expect(checkHelpText("Reste de VERMIFUGES pâte").blocked).toEqual(["vermifuge"]);
    expect(checkHelpText("Anti-inflammatoire").blocked).toEqual(["anti-inflammatoire"]);
    expect(checkHelpText("Médicament").blocked).toEqual(["medicament"]);
    expect(checkHelpText("Pommade cicatrisante").review).toEqual(["pommade"]);
    expect(checkHelpText("Granulés floconnés, sac de 20 kg").blocked).toEqual([]);
    expect(checkHelpText("Granulés floconnés, sac de 20 kg").review).toEqual([]);
    // « soin » n'est pas trouvé dans « besoin ».
    expect(checkHelpText("J'ai besoin de foin").review).toEqual([]);
    expect(checkHelpText("Poulain à vendre").blocked).toEqual(["poulain a vendre"]);
    expect(checkHelpText("Poulain à vendre").review).toEqual([]);
    expect(checkHelpText("10 € le sac").review).toEqual(["€"]);
  });

  it("exige DLC et emballage fermé pour une offre d'aliments", () => {
    const base = { kind: "offer", category: "feed", product: "Floconnés", quantity: 2, unit: "bag", postalCode: "22600", acceptWarning: true } as const;
    expect(createHelpBody.safeParse(base).success).toBe(false);
    expect(createHelpBody.safeParse({ ...base, dlc: "2027-03-01", sealed: true }).success).toBe(true);
    expect(createHelpBody.safeParse({ ...base, kind: "request" }).success).toBe(true);
    expect(createHelpBody.safeParse({ ...base, category: "forage" }).success).toBe(true);
  });

  it("l'initiateur gère, les autres répondent", () => {
    expect(allowedHelpActions(ctx({ isInitiator: true }))).toEqual(["edit", "extend", "retain_response", "resolve", "cancel"]);
    expect(allowedHelpActions(ctx())).toEqual(["respond"]);
    expect(allowedHelpActions(ctx({ myResponse: "retained" }))).toEqual(["withdraw_response"]);
    expect(allowedHelpActions(ctx({ status: "closed", isInitiator: true }))).toEqual(["republish"]);
    expect(allowedHelpActions(ctx({ status: "pending_review", isInitiator: true }))).toEqual(["edit", "cancel"]);
    expect(allowedHelpActions(ctx({ status: "pending_review" }))).toEqual([]);
  });

  it("une offre se partage, une demande retient une réponse à la fois", () => {
    expect(helpDenyReason("retain_response", ctx({ isInitiator: true, retainedCount: 2 }))).toBeNull();
    expect(helpDenyReason("retain_response", ctx({ isInitiator: true, kind: "request", retainedCount: 1 }))).toBe("ONE_RETAINED");
    expect(helpDenyReason("extend", ctx({ isInitiator: true, extended: true }))).toBe("ALREADY_EXTENDED");
  });

  it("une annonce fermée ne se rouvre pas", () => {
    expect(isAllowedHelpTransition("closed", "open")).toBe(false);
    expect(isAllowedHelpTransition("pending_review", "open")).toBe(true);
  });

  it("affiche les quantités en français", () => {
    expect(formatQuantity(1, "bag")).toBe("1 sac");
    expect(formatQuantity(2.5, "bale")).toBe("2,5 balles");
  });
});

describe("Adopt my foal", () => {
  const base: FoalActionContext = { status: "open", kind: "orphan", isInitiator: true, myResponse: null, hasProposal: false, canExtend: true };
  it("une seule proposition à la fois ; l'initiateur ne répond pas à sa propre annonce", () => {
    expect(allowedFoalActions(base)).toEqual(["edit", "extend", "propose", "cancel"]);
    expect(foalDenyReason("propose", { ...base, hasProposal: true })).toBe("PROPOSAL_PENDING");
    expect(foalDenyReason("respond", base)).toBe("NOT_ALLOWED_FOR_ROLE");
  });
  it("le répondant proposé accepte ou décline ; une annonce en relation est finale", () => {
    const r: FoalActionContext = { ...base, isInitiator: false, myResponse: "proposed" };
    expect(allowedFoalActions(r)).toEqual(["withdraw_response", "accept_proposal", "decline_proposal"]);
    expect(allowedFoalActions({ ...base, status: "matched" })).toEqual([]);
    expect(allowedFoalActions({ ...base, status: "expired" })).toEqual(["republish"]);
    expect(foalDenyReason("extend", { ...base, kind: "mare" })).toBe("CANNOT_EXTEND");
  });
  it("refuse les mots de vente", () => {
    expect(checkFoalText("Pouliche à vendre")).toEqual(["a vendre"]);
    expect(checkFoalText("Participation 50 €")).toEqual(["€"]);
    expect(checkFoalText("Jument calme, bonne laitière")).toEqual([]);
  });
});
