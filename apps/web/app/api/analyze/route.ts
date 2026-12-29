import { getAtmStrike } from "@/upstoxservices/getAtmStrike";
import { getInstrumentId } from "@/upstoxservices/getInstrumentId";
import { getLotSize } from "@/upstoxservices/getLotSize";
import { getOptions } from "@/upstoxservices/getOptions";

import { parseCompany, toAnalysisRow, UnauthorizedError } from "@optionpilot/shared";
import { buildAnalysisPayload } from "@/lib/analysis-result";
import { resolveLiveInstrument } from "@/lib/live-expiry";
import { getRequestUserId } from "@/lib/auth/request-user";
import { prisma } from "@/lib/db";
import type { Prisma } from "@/generated/prisma/client";
import { NextResponse } from "next/server";

export async function POST(request: Request) {
  try {
    const userId = await getRequestUserId(request);

    const company = parseCompany(await request.json());

    const instruments = await getInstrumentId(company);
    const underlying_key = instruments.find(
      (instrument: { underlying_key?: unknown }) => typeof instrument?.underlying_key === "string",
    )?.underlying_key as string | undefined;

    if (!underlying_key) {
      return NextResponse.json({ error: "No options found for this company" }, { status: 404 });
    }

    const instrument = await resolveLiveInstrument({ underlyingKey: underlying_key, candidates: instruments });
    if (!instrument) {
      return NextResponse.json({ error: "No live options found for this company" }, { status: 404 });
    }

    const expiry_date = instrument.expiry;
    const fallbackLotSize = typeof instrument.lot_size === "number" && instrument.lot_size > 0 ? instrument.lot_size : 1;
    const [options, lot_size] = await Promise.all([
      getOptions(underlying_key, expiry_date),
      getLotSize(underlying_key, expiry_date).catch(() => fallbackLotSize),
    ]);

    if (!getAtmStrike(options)) {
      return NextResponse.json({ error: "No option chain data found" }, { status: 404 });
    }

    const payload = buildAnalysisPayload({
      underlyingKey: underlying_key,
      companyName: typeof instrument.name === "string" ? instrument.name : undefined,
      expiryDate: expiry_date,
      lotSize: lot_size,
      chain: options,
    });

    const row = await prisma.analysis.create({
      data: {
        id: crypto.randomUUID(),
        ...toAnalysisRow(userId, company, payload),
        result: payload as Prisma.InputJsonValue,
        updatedAt: new Date(),
      },
    });

    return NextResponse.json({ ...payload, id: row.id });
  } catch (error) {
    console.error("[/api/analyze error]:", error);
    if (error instanceof UnauthorizedError) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const message = error instanceof Error ? error.message : String(error);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
