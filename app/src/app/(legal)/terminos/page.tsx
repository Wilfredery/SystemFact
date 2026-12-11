import type { Metadata } from "next";
import Link from "next/link";
import {
  LegalDocumentShell,
  LegalSection,
} from "@/components/legal/LegalDocumentShell";
import {
  LEGAL_DOCUMENTS,
  LEGAL_ENTITY,
  describirTitular,
} from "@/modules/legal/domain/legal-documents";

export const metadata: Metadata = {
  title: "Términos y condiciones — SystemFact",
  description:
    "Reglas de uso de SystemFact, responsabilidades de cada parte y límites de responsabilidad.",
};

export default function TerminosPage() {
  return (
    <LegalDocumentShell documento="terminos" titulo="Términos y condiciones">
      <LegalSection titulo="1. Quiénes somos y qué aceptas">
        <p>
          SystemFact es un sistema de facturación con NCF para República Dominicana, operado por{" "}
          {describirTitular(LEGAL_ENTITY)}. Al iniciar sesión y usar el sistema aceptas estos términos y la{" "}
          <Link href={LEGAL_DOCUMENTS.privacidad.path} className="text-link underline">
            Política de privacidad
          </Link>
          .
        </p>
      </LegalSection>

      <LegalSection titulo="2. Cuentas">
        <p>
          Las cuentas las crea el operador para cada empresa; no existe registro público. Eres
          responsable de mantener en secreto tu contraseña y de lo que se haga con tu cuenta. El
          administrador de cada empresa responde por las personas usuarias que crea y por los
          permisos que les da. Avísanos de inmediato si sospechas un uso no autorizado.
        </p>
      </LegalSection>

      <LegalSection titulo="3. Uso aceptable">
        <p>
          No puedes intentar acceder a datos de otra empresa, saltarte los controles de seguridad,
          sobrecargar el sistema ni usarlo para fines ilícitos. Podemos suspender una cuenta que
          incumpla estas reglas o ponga en riesgo la seguridad del sistema.
        </p>
      </LegalSection>

      <LegalSection titulo="4. Responsabilidad sobre los datos fiscales">
        <p>
          SystemFact es una herramienta de apoyo. Cada empresa es responsable de la exactitud de
          los datos que registra (clientes, productos, precios, impuestos) y de las secuencias de
          NCF autorizadas por la DGII que configura. Los reportes 607 y 608 se generan con los
          datos registrados: revísalos antes de presentarlos. SystemFact no sustituye el consejo
          de tu contador ni de tu asesor fiscal.
        </p>
      </LegalSection>

      <LegalSection titulo="5. Disponibilidad">
        <p>
          Trabajamos para que el servicio esté disponible, pero no garantizamos que funcione sin
          interrupciones ni errores. Podemos hacer mantenimiento y actualizaciones, y procuraremos
          avisar cuando sea posible.
        </p>
      </LegalSection>

      <LegalSection titulo="6. Precio, prueba, cobros y cancelación">
        <p>
          El servicio se ofrece en dos planes por empresa: mensual por US$ 10.00 y anual por
          US$ 100.00. Los precios publicados ya incluyen los impuestos aplicables, incluido el
          ITBIS. El cobro y la factura los emite Paddle, nuestro socio de pagos, como
          comerciante registrado; si tu empresa necesita un comprobante fiscal dominicano,
          escríbenos y lo coordinamos.
        </p>
        <p>
          Toda cuenta nueva comienza con 7 días de prueba sin costo. Vencida la prueba, se cobra
          el plan elegido. Una vez cobrado un período no se reembolsa: el dinero de la prueba no
          se cobra y lo que ya pagaste cubre el período completo, aunque canceles antes de que
          termine.
        </p>
        <p>
          Puedes cancelar en cualquier momento con al menos 15 días de aviso (aplica igual al
          plan mensual y al anual). La cancelación detiene los cobros futuros al final del
          período pagado. Tras cancelar o vencer tu acceso, puedes descargar tus datos durante
          30 días hábiles; después eliminamos o anonimizamos los datos personales que la
          normativa fiscal no nos obligue a conservar (los documentos fiscales se rigen por su
          propio plazo de conservación).
        </p>
      </LegalSection>

      <LegalSection titulo="7. Limitación de responsabilidad">
        <p>
          En la medida que la ley lo permita, SystemFact no responde por daños indirectos, lucro
          cesante, pérdida de oportunidades ni por multas, recargos o sanciones fiscales
          originados en datos incorrectos o incompletos registrados por la empresa, o en
          decisiones tomadas sin revisar los reportes. Cuando exista responsabilidad, quedará
          limitada al monto pagado por el servicio en los 12 meses anteriores al hecho que la
          origina. Nada de lo anterior limita la responsabilidad por dolo, fraude o negligencia grave, ni los derechos que la ley no permita limitar.
        </p>
      </LegalSection>

      <LegalSection titulo="8. Propiedad intelectual">
        <p>
          El software, el diseño y la marca de SystemFact pertenecen a su titular. Los datos que
          cada empresa registra siguen siendo de esa empresa.
        </p>
      </LegalSection>

      <LegalSection titulo="9. Ley aplicable y tribunales">
        <p>
          Estos términos se rigen por las leyes de la República Dominicana. Cualquier disputa se
          someterá a los tribunales competentes de Santo Domingo, Distrito Nacional, República Dominicana.
        </p>
      </LegalSection>

      <LegalSection titulo="10. Cambios y contacto">
        <p>
          Si cambiamos estos términos de forma sustancial, publicaremos la nueva versión aquí con
          su fecha de vigencia (versión actual: {LEGAL_DOCUMENTS.terminos.version}). Para
          cualquier consulta escríbenos a {LEGAL_ENTITY.correoContacto}.
        </p>
      </LegalSection>
    </LegalDocumentShell>
  );
}
