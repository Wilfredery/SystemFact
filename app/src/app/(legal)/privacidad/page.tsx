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
  title: "Política de privacidad — SystemFact",
  description:
    "Qué datos trata SystemFact, para qué, con quién los comparte y cómo ejercer tus derechos.",
};

export default function PrivacidadPage() {
  return (
    <LegalDocumentShell documento="privacidad" titulo="Política de privacidad">
      <LegalSection titulo="1. Quién es quién">
        <p>
          SystemFact es un sistema de facturación con NCF para República Dominicana, operado por{" "}
          {describirTitular(LEGAL_ENTITY)}.
        </p>
        <p>
          Cada empresa que usa SystemFact es la <strong>responsable</strong> de los datos de sus
          propios clientes, proveedores y documentos: decide qué registra y para qué. SystemFact
          actúa como <strong>encargado</strong> de esos datos, es decir, los trata solo para
          prestar el servicio y siguiendo las instrucciones de la empresa. Sobre los datos de la
          cuenta de cada persona usuaria (sección 2), SystemFact es el responsable.
        </p>
      </LegalSection>

      <LegalSection titulo="2. Qué datos tratamos">
        <ul className="list-disc pl-5">
          <li>
            <strong>Cuenta de usuario:</strong> nombre, nombre de usuario, empresa, sucursal
            asignada y rol. No usamos tu correo personal para iniciar sesión. Tu contraseña la
            gestiona el servicio de autenticación y nosotros no la almacenamos.
          </li>
          <li>
            <strong>Datos que la empresa registra:</strong> nombre, teléfono, RNC o cédula y
            dirección de sus clientes y proveedores; productos, inventario, ventas, cobros,
            devoluciones y comprobantes fiscales.
          </li>
          <li>
            <strong>Registros de seguridad y auditoría:</strong> quién hizo qué y cuándo, e
            intentos de acceso (con el nombre de usuario escrito y la dirección IP), para proteger
            la cuenta y los datos de cada empresa y limitar los intentos de adivinar contraseñas.
          </li>
        </ul>
        <p>Recogemos solo lo necesario para que el sistema funcione.</p>
      </LegalSection>

      <LegalSection titulo="3. Para qué los usamos">
        <ul className="list-disc pl-5">
          <li>Prestar el servicio: emitir documentos, controlar inventario y generar reportes.</li>
          <li>Cumplir las obligaciones fiscales de cada empresa (por ejemplo, los reportes 607 y 608).</li>
          <li>Mantener la seguridad del sistema y prevenir accesos no autorizados.</li>
        </ul>
        <p>No vendemos datos personales ni los usamos para publicidad.</p>
      </LegalSection>

      <LegalSection titulo="4. Cookies">
        <p>
          SystemFact usa <strong>únicamente cookies estrictamente necesarias</strong>: las de
          sesión del servicio de autenticación (su nombre empieza por <code>sb-</code>), que
          mantienen tu sesión iniciada. Sin ellas no puedes entrar al sistema.
        </p>
        <p>
          No usamos cookies ni herramientas de analítica, publicidad, seguimiento ni grabación de
          sesiones, ni scripts de terceros que rastreen tu actividad. Por eso no te mostramos un
          aviso para aceptar o rechazar cookies. Si en el futuro agregáramos alguna herramienta de
          ese tipo, solo se activaría con tu consentimiento previo y actualizaríamos esta política.
        </p>
      </LegalSection>

      <LegalSection titulo="5. Con quién compartimos datos">
        <p>
          Solo con proveedores que tratan datos por nuestra cuenta para operar el servicio
          (alojamiento y base de datos: Supabase y Vercel), y con autoridades cuando una ley o una
          orden válida lo exija. La base de datos está alojada en centros de datos de Estados Unidos, por lo que tus datos se transfieren y almacenan fuera de la República Dominicana. No compartimos datos con terceros para sus propios
          fines.
        </p>
      </LegalSection>

      <LegalSection titulo="6. Cuánto tiempo los conservamos">
        <p>
          Los documentos fiscales nunca se borran. Los registros de auditoría y de intentos de
          acceso (incluida la dirección IP) se conservan sin plazo de eliminación. Las personas
          usuarias se desactivan y los datos personales de los clientes pueden anonimizarse; no
          se borran. Cuando una empresa cancela el servicio o su acceso vence, sus datos
          permanecen descargables durante 30 días hábiles; después eliminamos o anonimizamos los
          datos personales que la normativa fiscal no nos obligue a conservar.
        </p>
      </LegalSection>

      <LegalSection titulo="7. Tus derechos">
        <p>
          Conforme a la Ley 172-13 sobre Protección Integral de los Datos Personales, puedes pedir
          acceso, rectificación, actualización y supresión de tus datos personales, y oponerte a
          su tratamiento cuando corresponda. Escríbenos a {LEGAL_ENTITY.correoContacto} y
          responderemos en un plazo de 30 días hábiles.
        </p>
        <p>
          Si tus datos los registró una empresa como cliente o proveedor suyo, dirige primero tu
          solicitud a esa empresa, que es la responsable; nosotros la ayudaremos a atenderla. La
          supresión puede limitarse cuando una obligación fiscal exige conservar el documento.
        </p>
      </LegalSection>

      <LegalSection titulo="8. Seguridad">
        <p>
          Usamos conexión cifrada (HTTPS), separación de los datos de cada empresa, control de
          acceso por rol y sucursal verificado en el servidor, y un registro de auditoría protegido
          contra modificaciones mediante controles de la base de datos. Ningún sistema es infalible: si ocurre un incidente que afecte datos
          personales, avisaremos sin demora a las empresas afectadas.
        </p>
      </LegalSection>

      <LegalSection titulo="9. Descarga pública de facturas por QR">
        <p>
          El recibo impreso de una venta puede llevar un código QR. El enlace del QR permite que{" "}
          <strong>cualquier persona que tenga el enlace del código QR impreso</strong> descargue la
          factura en PDF, sin iniciar sesión, durante 30 días desde su emisión. Pasado ese plazo, o
          si la factura se anula o se cancela, el enlace deja de funcionar.
        </p>
        <ul className="list-disc pl-5">
          <li>
            El PDF muestra los datos fiscales de la empresa, las líneas de la factura y los
            totales.
          </li>
          <li>
            Muestra el nombre y el RNC del cliente solo en facturas fiscales (B01) a una empresa
            con RNC de 9 dígitos; en cualquier otro caso muestra &quot;Consumidor final&quot;.
          </li>
          <li>Nunca muestra el teléfono, la dirección ni la cédula del cliente.</li>
          <li>
            El enlace no está atado a la identidad del comprador: quien lo tenga puede abrirlo. La
            empresa puede revocarlo; un PDF ya descargado no se puede retirar.
          </li>
        </ul>
        <p>
          El comprador es el titular de los datos de la factura y puede ejercer sus derechos como
          se explica en la sección 7. La descarga no usa cookies ni rastreo, y son los mismos datos
          que ya se conservan para la factura.
        </p>
      </LegalSection>

      <LegalSection titulo="10. Cambios a esta política">
        <p>
          Si cambiamos esta política de forma sustancial, publicaremos la nueva versión aquí con
          su fecha de vigencia (versión actual: {LEGAL_DOCUMENTS.privacidad.version}). Consulta
          también los{" "}
          <Link href={LEGAL_DOCUMENTS.terminos.path} className="text-link underline">
            Términos y condiciones
          </Link>
          .
        </p>
      </LegalSection>
    </LegalDocumentShell>
  );
}
