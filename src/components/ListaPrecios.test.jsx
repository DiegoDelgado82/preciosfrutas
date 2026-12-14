import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { collection, doc, onSnapshot, updateDoc } from "firebase/firestore";
import Swal from "sweetalert2";
import { obtenerFechasDeCreacion } from "../utils/ordenPrecios";
import ListaPrecios from "./ListaPrecios";

jest.mock("../firebaseConfig", () => ({ db: {} }));
jest.mock("firebase/firestore", () => ({
  collection: jest.fn(),
  deleteDoc: jest.fn(),
  doc: jest.fn(),
  getDocs: jest.fn(),
  onSnapshot: jest.fn(),
  updateDoc: jest.fn()
}));
jest.mock("sweetalert2", () => ({ fire: jest.fn() }));
jest.mock("xlsx", () => ({}));
jest.mock("../utils/ordenPrecios", () => ({
  obtenerFechasDeCreacion: jest.fn()
}), { virtual: true });

const writeText = jest.fn();

beforeEach(() => {
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText }
  });
  writeText.mockReset().mockResolvedValue(undefined);
  collection.mockImplementation((_db, path) => ({ path }));
  doc.mockImplementation((_db, path, id) => ({ path, id }));
  updateDoc.mockResolvedValue(undefined);
  obtenerFechasDeCreacion.mockResolvedValue({});
  Swal.fire.mockResolvedValue({});
});

let receiveSnapshot;

const emitPrices = (prices) => {
  receiveSnapshot({
    docs: prices.map((price, index) => ({
      id: `price-${index}`,
      data: () => price
    }))
  });
};

const renderPrices = async (prices) => {
  onSnapshot.mockImplementation((_reference, callback) => {
    receiveSnapshot = callback;
    emitPrices(prices);
    return jest.fn();
  });
  let result;
  await act(async () => { result = render(<ListaPrecios />); });
  return result;
};

test("copies only the selected type as EAN, tab and quantity, preserving leading zeroes", async () => {
  await renderPrices([
    { ean: "0012345678901", cantidad: 3, tipo: "Peroquet", descripcion: "MANZANA" },
    { ean: "0098765432100", cantidad: 7, tipo: "A4", descripcion: "PERA" },
    { ean: "1111111111111", cantidad: 4, tipo: "Imagen", descripcion: "IMAGEN" },
    { ean: "2222222222222", cantidad: 5, tipo: "Semáforo", descripcion: "SEMAFORO" },
    { ean: "0000000000002", cantidad: 2, tipo: "Peroquet", descripcion: "BANANA" },
    { ean: "0000000000003", cantidad: 9, tipo: "A4", descripcion: "NARANJA" }
  ]);

  fireEvent.click(screen.getByRole("button", { name: /copiar peroquet/i }));
  await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
  expect(writeText).toHaveBeenLastCalledWith("0012345678901\t3\n0000000000002\t2");
  await waitFor(() => expect(Swal.fire).toHaveBeenCalledWith(expect.objectContaining({ icon: "success" })));

  fireEvent.click(screen.getByRole("button", { name: /copiar a4/i }));
  await waitFor(() => expect(writeText).toHaveBeenCalledTimes(2));
  expect(writeText).toHaveBeenLastCalledWith("0098765432100\t7\n0000000000003\t9");
});

test("automatically saves quantity and type separately and copies optimistic values", async () => {
  const initialPrice = { ean: "000123", cantidad: 3, tipo: "Peroquet", descripcion: "MANZANA" };
  let finishQuantity;
  updateDoc.mockReturnValueOnce(new Promise((resolve) => { finishQuantity = resolve; }));
  await renderPrices([initialPrice]);

  const cantidad = screen.getByRole("spinbutton", { name: "Cantidad de MANZANA" });
  const tipo = screen.getByRole("combobox", { name: "Tipo de MANZANA" });
  expect(screen.queryByRole("button", { name: /guardar cambios/i })).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Eliminar MANZANA" })).toBeInTheDocument();

  fireEvent.change(cantidad, { target: { value: "7" } });
  expect(updateDoc).toHaveBeenCalledWith(
    { path: "precios_faltantes", id: "price-0" }, { cantidad: 7 }
  );
  expect(cantidad).toHaveValue(7);
  fireEvent.click(screen.getByRole("button", { name: /copiar peroquet/i }));
  await waitFor(() => expect(writeText).toHaveBeenLastCalledWith("000123\t7"));
  await act(async () => { finishQuantity(); });

  let finishType;
  updateDoc.mockReturnValueOnce(new Promise((resolve) => { finishType = resolve; }));
  fireEvent.change(tipo, { target: { value: "A4" } });
  expect(updateDoc).toHaveBeenCalledTimes(2);
  expect(updateDoc).toHaveBeenLastCalledWith(
    { path: "precios_faltantes", id: "price-0" }, { tipo: "A4" }
  );
  expect(tipo).toHaveValue("A4");
  expect(screen.getByRole("button", { name: /copiar peroquet/i })).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: /copiar a4/i }));
  await waitFor(() => expect(writeText).toHaveBeenLastCalledWith("000123\t7"));
  expect(writeText).toHaveBeenCalledTimes(2);
  await act(async () => { finishType(); });
});

test.each(["", "0", "1.5"])("does not save invalid quantity %p and restores the last valid value on blur", async (invalid) => {
  await renderPrices([{ ean: "000123", cantidad: 3, tipo: "Peroquet", descripcion: "MANZANA" }]);
  const cantidad = screen.getByRole("spinbutton", { name: "Cantidad de MANZANA" });

  await act(async () => {
    fireEvent.change(cantidad, { target: { value: "5" } });
  });
  expect(updateDoc).toHaveBeenCalledWith(
    { path: "precios_faltantes", id: "price-0" }, { cantidad: 5 }
  );
  updateDoc.mockClear();
  Swal.fire.mockClear();

  fireEvent.change(cantidad, { target: { value: invalid } });
  expect(updateDoc).not.toHaveBeenCalled();
  fireEvent.blur(cantidad);

  await waitFor(() => expect(cantidad).toHaveValue(5));
  expect(updateDoc).not.toHaveBeenCalled();
  expect(Swal.fire).toHaveBeenCalled();
});

test.each([
  ["quantity", "spinbutton", "Cantidad de MANZANA", "8", 3],
  ["type", "combobox", "Tipo de MANZANA", "A4", "Peroquet"]
])("restores the previous %s and copied values if automatic saving fails", async (_field, role, name, changed, previous) => {
  updateDoc.mockRejectedValueOnce(new Error("Save denied"));
  const consoleError = jest.spyOn(console, "error").mockImplementation(() => {});

  try {
    await renderPrices([{ ean: "000123", cantidad: 3, tipo: "Peroquet", descripcion: "MANZANA" }]);
    const input = screen.getByRole(role, { name });
    fireEvent.change(input, { target: { value: changed } });

    await waitFor(() => expect(input).toHaveValue(previous));
    expect(updateDoc).toHaveBeenCalledTimes(1);
    expect(Swal.fire.mock.calls.some((args) => args[0]?.icon === "error" || args[2] === "error")).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: /copiar peroquet/i }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith("000123\t3"));
    expect(screen.getByRole("button", { name: /copiar a4/i })).toBeDisabled();
  } finally {
    consoleError.mockRestore();
  }
});

test("reflects remote quantity and type changes in the controlled fields and clipboard", async () => {
  const initialPrice = { ean: "000123", cantidad: 3, tipo: "Peroquet", descripcion: "MANZANA" };
  await renderPrices([initialPrice]);

  await act(async () => {
    emitPrices([{ ...initialPrice, cantidad: 6, tipo: "A4" }]);
  });

  expect(screen.getByRole("spinbutton", { name: "Cantidad de MANZANA" })).toHaveValue(6);
  expect(screen.getByRole("combobox", { name: "Tipo de MANZANA" })).toHaveValue("A4");
  expect(updateDoc).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: /copiar a4/i }));
  await waitFor(() => expect(writeText).toHaveBeenCalledWith("000123\t6"));
});

const visibleProductOrder = () => screen.getAllByRole("spinbutton").map((input) => input.getAttribute("aria-label"));

test("orders rows and clipboard from oldest to newest Firestore creation timestamp", async () => {
  await renderPrices([
    { ean: "003", cantidad: 3, tipo: "Peroquet", descripcion: "NUEVO", creadoEn: { toMillis: () => 3000 } },
    { ean: "001", cantidad: 1, tipo: "Peroquet", descripcion: "ANTIGUO", creadoEn: { toMillis: () => 1000 } },
    { ean: "002", cantidad: 2, tipo: "Peroquet", descripcion: "MEDIO", creadoEn: { toMillis: () => 2000 } }
  ]);

  await waitFor(() => expect(visibleProductOrder()).toEqual([
    "Cantidad de ANTIGUO", "Cantidad de MEDIO", "Cantidad de NUEVO"
  ]));
  fireEvent.click(screen.getByRole("button", { name: /copiar peroquet/i }));
  await waitFor(() => expect(writeText).toHaveBeenCalledWith("001\t1\n002\t2\n003\t3"));
});

test("mixes legacy creation metadata with Firestore timestamps to preserve creation order", async () => {
  obtenerFechasDeCreacion.mockResolvedValue({ "price-0": 3000, "price-2": 1000 });
  await renderPrices([
    { ean: "003", cantidad: 3, tipo: "A4", descripcion: "LEGACY NUEVO" },
    { ean: "002", cantidad: 2, tipo: "A4", descripcion: "MEDIO", creadoEn: { toMillis: () => 2000 } },
    { ean: "001", cantidad: 1, tipo: "A4", descripcion: "LEGACY ANTIGUO" }
  ]);

  await waitFor(() => expect(visibleProductOrder()).toEqual([
    "Cantidad de LEGACY ANTIGUO", "Cantidad de MEDIO", "Cantidad de LEGACY NUEVO"
  ]));
  fireEvent.click(screen.getByRole("button", { name: /copiar a4/i }));
  await waitFor(() => expect(writeText).toHaveBeenCalledWith("001\t1\n002\t2\n003\t3"));
});

test("loads creation metadata for new legacy prices without reloading it for existing edits", async () => {
  obtenerFechasDeCreacion
    .mockResolvedValueOnce({ "price-0": 1000 })
    .mockResolvedValueOnce({ "price-2": 3000 });
  const oldest = { ean: "001", cantidad: 1, tipo: "Peroquet", descripcion: "LEGACY ANTIGUO" };
  const middle = {
    ean: "002", cantidad: 2, tipo: "Peroquet", descripcion: "MEDIO", creadoEn: { toMillis: () => 2000 }
  };
  const newest = { ean: "003", cantidad: 3, tipo: "Peroquet", descripcion: "LEGACY NUEVO" };
  await renderPrices([oldest, middle]);
  expect(obtenerFechasDeCreacion).toHaveBeenCalledTimes(1);

  await act(async () => {
    emitPrices([{ ...oldest, cantidad: 4 }, middle]);
  });
  expect(obtenerFechasDeCreacion).toHaveBeenCalledTimes(1);

  await act(async () => {
    emitPrices([{ ...oldest, cantidad: 4 }, middle, newest]);
  });
  await waitFor(() => expect(visibleProductOrder()).toEqual([
    "Cantidad de LEGACY ANTIGUO", "Cantidad de MEDIO", "Cantidad de LEGACY NUEVO"
  ]));
  expect(obtenerFechasDeCreacion).toHaveBeenCalledTimes(2);

  await act(async () => {
    emitPrices([{ ...oldest, cantidad: 4 }, middle, { ...newest, cantidad: 5 }]);
  });
  expect(obtenerFechasDeCreacion).toHaveBeenCalledTimes(2);
  expect(updateDoc).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: /copiar peroquet/i }));
  await waitFor(() => expect(writeText).toHaveBeenCalledWith("001\t4\n002\t2\n003\t5"));
});

test.each([
  ["no prices", []],
  ["only excluded types", [
    { ean: "111", cantidad: 1, tipo: "Imágen", descripcion: "IMAGEN" },
    { ean: "222", cantidad: 1, tipo: "Semáforo", descripcion: "SEMAFORO" }
  ]]
])("disables both copy buttons when there are %s", async (_description, prices) => {
  await renderPrices(prices);

  const peroquet = screen.getByRole("button", { name: /copiar peroquet/i });
  const a4 = screen.getByRole("button", { name: /copiar a4/i });
  expect(peroquet).toBeDisabled();
  expect(a4).toBeDisabled();
  fireEvent.click(peroquet);
  fireEvent.click(a4);
  expect(writeText).not.toHaveBeenCalled();
});

test.each([
  ["Peroquet", /copiar peroquet/i, /copiar a4/i],
  ["A4", /copiar a4/i, /copiar peroquet/i]
])("enables only the category with saved %s prices", async (tipo, enabledName, disabledName) => {
  await renderPrices([{ ean: "000123", cantidad: 1, tipo, descripcion: "PRODUCTO" }]);

  expect(screen.getByRole("button", { name: enabledName })).toBeEnabled();
  expect(screen.getByRole("button", { name: disabledName })).toBeDisabled();
});

test("reports a clipboard failure without showing success", async () => {
  writeText.mockRejectedValueOnce(new Error("Clipboard denied"));
  const consoleError = jest.spyOn(console, "error").mockImplementation(() => {});

  try {
    await renderPrices([{ ean: "000123", cantidad: 2, tipo: "Peroquet", descripcion: "MANZANA" }]);
    fireEvent.click(screen.getByRole("button", { name: /copiar peroquet/i }));

    await waitFor(() => expect(Swal.fire).toHaveBeenCalled());
    const alerts = Swal.fire.mock.calls;
    expect(alerts.some((args) => args[0]?.icon === "error" || args[2] === "error")).toBe(true);
    expect(alerts.some((args) => args[0]?.icon === "success" || args[2] === "success")).toBe(false);
  } finally {
    consoleError.mockRestore();
  }
});
