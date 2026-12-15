export type StatementRow = readonly [date: string, merchant: string, amount: string];

export interface Statement {
  bank: string;
  closing: string;
  rows: readonly StatementRow[];
}

const escapePdfText = (text: string): string => text.replace(/[\\()]/g, '\\$&');

function onePagePdf(runs: ReadonlyArray<readonly [number, number, string]>): Uint8Array {
  const content = runs.map(([x, y, text]) => `BT /F1 10 Tf ${x} ${y} Td (${escapePdfText(text)}) Tj ET`).join('\n');
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let out = '%PDF-1.4\n';
  const offsets: number[] = [];
  objects.forEach((body, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xrefAt = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) out += `${String(offset).padStart(10, '0')} 00000 n \n`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefAt}\n%%EOF\n`;
  return new TextEncoder().encode(out);
}

export function statementPdf(statement: Statement): Uint8Array {
  const runs: Array<readonly [number, number, string]> = [
    [72, 740, statement.bank],
    [72, 724, `Statement closing date ${statement.closing}`],
  ];
  let y = 690;
  for (const [date, merchant, amount] of statement.rows) {
    runs.push([72, y, date], [150, y, merchant], [480, y, amount]);
    y -= 18;
  }
  return onePagePdf(runs);
}

export const SAMPLE_STATEMENT: Statement = {
  bank: 'Northwind Credit Union Card Statement',
  closing: '11/30/2026',
  rows: [
    ['11/03', 'HARBORVIEW GROCER', '45.67'],
    ['11/07', 'PINE STREET HARDWARE', '120.00'],
    ['11/12', 'LAKESIDE BOOKS', '18.25'],
    ['11/15', 'PAYMENT THANK YOU', '-200.00'],
  ],
};

export const sampleStatementPdf = (): Uint8Array => statementPdf(SAMPLE_STATEMENT);
