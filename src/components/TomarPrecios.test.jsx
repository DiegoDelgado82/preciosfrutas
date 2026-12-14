import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { addDoc, collection, getDocs, serverTimestamp } from "firebase/firestore";
import $ from "jquery";
import { useNavigate } from "react-router-dom";
import Swal from "sweetalert2";
import TomarPrecios from "./TomarPrecios";

jest.mock("../firebaseConfig", () => ({ db: {} }));
jest.mock("firebase/firestore", () => ({
  collection: jest.fn(),
  addDoc: jest.fn(),
  getDocs: jest.fn(),
  serverTimestamp: jest.fn()
}));
jest.mock("jquery", () => jest.fn());
jest.mock("jquery-ui-dist/jquery-ui", () => ({}));
jest.mock("react-router-dom", () => ({ useNavigate: jest.fn() }), { virtual: true });
jest.mock("sweetalert2", () => ({ fire: jest.fn() }));
jest.mock("./ListaPrecios", () => () => null);

const autocomplete = jest.fn();
const createdAt = { type: "server-timestamp-fixture" };

beforeEach(() => {
  collection.mockImplementation((_db, path) => ({ path }));
  getDocs.mockResolvedValue({
    empty: false,
    docs: [{
      id: "fixture-product",
      data: () => ({ descripcion: "MANZANA TEST", ean: "0012345678901", nro: 42 })
    }]
  });
  addDoc.mockResolvedValue({ id: "fixture-price" });
  serverTimestamp.mockReturnValue(createdAt);
  $.mockReturnValue({ autocomplete });
  useNavigate.mockReturnValue(jest.fn());
  Swal.fire.mockResolvedValue({});
});

const renderLoadedForm = async () => {
  render(<TomarPrecios />);
  await waitFor(() => expect(autocomplete).toHaveBeenCalledWith(expect.objectContaining({
    source: ["MANZANA TEST"]
  })));
  return {
    descripcion: screen.getByRole("textbox"),
    cantidad: screen.getByLabelText(/^cantidad$/i),
    tipo: screen.getByLabelText(/^tipo$/i),
    agregar: screen.getByRole("button", { name: /^agregar$/i })
  };
};

test("saves a server creation timestamp and selected type, then resets the next price to Peroquet", async () => {
  const form = await renderLoadedForm();
  expect(form.tipo).toHaveValue("Peroquet");
  fireEvent.change(form.descripcion, { target: { value: "manzana test" } });
  fireEvent.change(form.cantidad, { target: { value: "3" } });
  fireEvent.change(form.tipo, { target: { value: "A4" } });
  fireEvent.click(form.agregar);

  await waitFor(() => expect(addDoc).toHaveBeenCalledWith(
    { path: "precios_faltantes" },
    expect.objectContaining({
      descripcion: "MANZANA TEST",
      ean: "0012345678901",
      cantidad: 3,
      tipo: "A4",
      creadoEn: createdAt
    })
  ));
  await waitFor(() => expect(form.tipo).toHaveValue("Peroquet"));
  expect(form.descripcion).toHaveValue("");
  expect(form.cantidad).toHaveValue(1);

  fireEvent.change(form.descripcion, { target: { value: "MANZANA TEST" } });
  fireEvent.click(form.agregar);
  await waitFor(() => expect(addDoc).toHaveBeenCalledTimes(2));
  expect(addDoc).toHaveBeenLastCalledWith(
    { path: "precios_faltantes" },
    expect.objectContaining({ tipo: "Peroquet", cantidad: 1, creadoEn: createdAt })
  );
  expect(serverTimestamp).toHaveBeenCalledTimes(2);
});

test("keeps the selected type and entered values when saving fails", async () => {
  addDoc.mockRejectedValueOnce(new Error("Save failed"));
  const consoleError = jest.spyOn(console, "error").mockImplementation(() => {});

  try {
    const form = await renderLoadedForm();
    fireEvent.change(form.descripcion, { target: { value: "MANZANA TEST" } });
    fireEvent.change(form.cantidad, { target: { value: "4" } });
    fireEvent.change(form.tipo, { target: { value: "A4" } });
    fireEvent.click(form.agregar);

    await waitFor(() => expect(Swal.fire).toHaveBeenCalledWith(
      "Error", "No se pudo guardar", "error"
    ));
    expect(addDoc).toHaveBeenCalledTimes(1);
    expect(form.tipo).toHaveValue("A4");
    expect(form.descripcion).toHaveValue("MANZANA TEST");
    expect(form.cantidad).toHaveValue(4);
  } finally {
    consoleError.mockRestore();
  }
});
