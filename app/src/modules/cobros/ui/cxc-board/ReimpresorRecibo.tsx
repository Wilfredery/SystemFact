import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

/**
 * Reprint-by-number entry (R-C4). A persisted receipt is addressed by its company
 * `correlativoRecibo`, so the board exposes a small form to jump straight to the
 * non-fiscal reprint page for any number — the reprint route itself validates and
 * gates the read (a foreign/missing number surfaces `PAGO_NO_ENCONTRADO`).
 */
export function ReimpresorRecibo() {
  const router = useRouter();
  const [correlativo, setCorrelativo] = useState("");

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const n = Number.parseInt(correlativo.trim(), 10);
        if (Number.isInteger(n) && n > 0) {
          router.push(`/cobros/recibo/${n}`);
        }
      }}
      className="flex items-center gap-2"
      aria-label="Reimprimir recibo"
    >
      <Label htmlFor="recibo-correlativo">Reimprimir recibo #</Label>
      <Input
        id="recibo-correlativo"
        value={correlativo}
        inputMode="numeric"
        aria-label="Número de recibo a reimprimir"
        onChange={(e) => setCorrelativo(e.target.value)}
        className="w-28"
      />
      <Button type="submit" variant="outline" aria-label="Abrir recibo">
        Abrir
      </Button>
    </form>
  );
}
