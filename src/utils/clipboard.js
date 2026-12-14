export const copiarTexto = async (texto) => {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(texto);
    return;
  }

  // Permite copiar también al abrir la aplicación por HTTP en la red local.
  const campo = document.createElement("textarea");
  const elementoActivo = document.activeElement;
  campo.value = texto;
  campo.readOnly = true;
  campo.style.position = "fixed";
  campo.style.top = "0";
  campo.style.left = "-9999px";
  campo.style.fontSize = "16px";
  document.body.appendChild(campo);

  try {
    campo.focus();
    campo.select();
    campo.setSelectionRange(0, texto.length);
    if (!document.execCommand("copy")) {
      throw new Error("No se pudo copiar al portapapeles");
    }
  } finally {
    campo.remove();
    elementoActivo?.focus();
  }
};
