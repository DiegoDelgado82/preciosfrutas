import { obtenerFechasDeCreacion } from "./ordenPrecios";

const db = {
  app: { options: { projectId: "proyecto-prueba", apiKey: "clave de prueba" } }
};
const prefijo = "projects/proyecto-prueba/databases/(default)/documents/precios_faltantes/";
const fetchOriginal = Object.getOwnPropertyDescriptor(global, "fetch");

beforeEach(() => {
  Object.defineProperty(global, "fetch", {
    configurable: true,
    writable: true,
    value: jest.fn()
  });
});

afterEach(() => {
  if (fetchOriginal) {
    Object.defineProperty(global, "fetch", fetchOriginal);
  } else {
    delete global.fetch;
  }
});

const responder = (datos) => {
  fetch.mockResolvedValue({ ok: true, json: jest.fn().mockResolvedValue(datos) });
};

test("recupera varias fechas de creación con una consulta que solo proyecta nombres", async () => {
  responder([
    {
      document: {
        name: `${prefijo}primero`,
        createTime: "2026-12-14T09:10:11Z",
        updateTime: "2026-12-14T12:00:00Z"
      }
    },
    {
      document: {
        name: `${prefijo}segundo`,
        createTime: "2026-12-14T09:10:12.123456Z"
      }
    },
    { readTime: "2026-12-14T12:00:00Z" }
  ]);

  await expect(obtenerFechasDeCreacion(db)).resolves.toEqual({
    primero: Date.parse("2026-12-14T09:10:11Z"),
    segundo: Date.parse("2026-12-14T09:10:12.123Z")
  });
  expect(fetch).toHaveBeenCalledTimes(1);
  const [url, opciones] = fetch.mock.calls[0];
  expect(url).toBe(
    "https://firestore.googleapis.com/v1/projects/proyecto-prueba/databases/(default)/documents:runQuery?key=clave%20de%20prueba"
  );
  expect(opciones.method).toBe("POST");
  expect(opciones.headers).toEqual({ "Content-Type": "application/json" });
  expect(JSON.parse(opciones.body)).toEqual({
    structuredQuery: {
      from: [{ collectionId: "precios_faltantes" }],
      select: { fields: [{ fieldPath: "__name__" }] }
    }
  });
});

test("devuelve un mapa vacío cuando no hay documentos", async () => {
  responder([{ readTime: "2026-12-14T12:00:00Z" }]);
  await expect(obtenerFechasDeCreacion(db)).resolves.toEqual({});
});

test("rechaza un error HTTP sin tomarlo como una colección vacía", async () => {
  fetch.mockResolvedValue({ ok: false, status: 403 });
  await expect(obtenerFechasDeCreacion(db)).rejects.toThrow("HTTP 403");
});

test.each([
  { documents: [] },
  [null],
  [{}],
  [{ error: { message: "No autorizado" } }],
  [{ document: null }],
  [{ document: { name: `${prefijo}sin-fecha` } }],
  [{ document: { name: `${prefijo}fecha-invalida`, createTime: "fecha inválida" } }],
  [{ document: { name: `${prefijo}fecha-invalida`, createTime: "2026-99-99T09:10:11Z" } }],
  [{ document: { name: `${prefijo}solo-dia`, createTime: "2026-12-14" } }],
  [{ document: { createTime: "2026-12-14T09:10:11Z" } }],
  [{ document: { name: `${prefijo}otra/ruta`, createTime: "2026-12-14T09:10:11Z" } }],
  [{ document: { name: "projects/otro/databases/(default)/documents/precios_faltantes/id", createTime: "2026-12-14T09:10:11Z" } }]
])("rechaza respuestas inválidas: %j", async (datos) => {
  responder(datos);
  await expect(obtenerFechasDeCreacion(db)).rejects.toThrow("Respuesta inválida");
});

test("propaga errores de red", async () => {
  fetch.mockRejectedValue(new Error("Sin conexión"));
  await expect(obtenerFechasDeCreacion(db)).rejects.toThrow("Sin conexión");
});

test("propaga un cuerpo JSON ilegible", async () => {
  fetch.mockResolvedValue({ ok: true, json: jest.fn().mockRejectedValue(new SyntaxError("JSON inválido")) });
  await expect(obtenerFechasDeCreacion(db)).rejects.toThrow("JSON inválido");
});

test("rechaza una configuración incompleta antes de consultar", async () => {
  await expect(obtenerFechasDeCreacion({ app: { options: {} } })).rejects.toThrow("Falta la configuración");
  expect(fetch).not.toHaveBeenCalled();
});
