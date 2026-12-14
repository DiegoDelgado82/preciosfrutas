const respuestaInvalida = () => new Error("Respuesta inválida al consultar el orden de los precios");

export const obtenerFechasDeCreacion = async (db) => {
  const { projectId, apiKey } = db?.app?.options || {};
  if (!projectId || !apiKey) {
    throw new Error("Falta la configuración de Firebase para consultar el orden de los precios");
  }

  const parent = `projects/${projectId}/databases/(default)/documents`;
  const respuesta = await fetch(
    `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/(default)/documents:runQuery?key=${encodeURIComponent(apiKey)}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        structuredQuery: {
          from: [{ collectionId: "precios_faltantes" }],
          // Una proyección vacía devolvería todos los campos.
          select: { fields: [{ fieldPath: "__name__" }] }
        }
      })
    }
  );

  if (!respuesta.ok) {
    throw new Error(`No se pudo consultar el orden de los precios (HTTP ${respuesta.status})`);
  }

  const resultados = await respuesta.json();
  if (!Array.isArray(resultados)) throw respuestaInvalida();

  const prefijo = `${parent}/precios_faltantes/`;
  const fechas = [];

  for (const resultado of resultados) {
    if (!resultado || typeof resultado !== "object" || Array.isArray(resultado) || resultado.error) {
      throw respuestaInvalida();
    }

    if (!Object.prototype.hasOwnProperty.call(resultado, "document")) {
      // Firestore también envía mensajes de progreso o una consulta sin resultados.
      if (Number.isFinite(Date.parse(resultado.readTime)) || resultado.done === true) continue;
      throw respuestaInvalida();
    }

    const documento = resultado.document;
    if (
      !documento ||
      typeof documento.name !== "string" ||
      !documento.name.startsWith(prefijo) ||
      typeof documento.createTime !== "string" ||
      !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?Z$/.test(documento.createTime)
    ) {
      throw respuestaInvalida();
    }

    const id = documento.name.slice(prefijo.length);
    const fecha = Date.parse(documento.createTime);
    if (!id || id.includes("/") || !Number.isFinite(fecha)) throw respuestaInvalida();
    fechas.push([id, fecha]);
  }

  return Object.fromEntries(fechas);
};
