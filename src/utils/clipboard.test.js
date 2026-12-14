import { copiarTexto } from "./clipboard";

const clipboardOriginal = Object.getOwnPropertyDescriptor(navigator, "clipboard");
const execCommandOriginal = Object.getOwnPropertyDescriptor(document, "execCommand");

beforeEach(() => {
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: undefined
  });
  Object.defineProperty(document, "execCommand", {
    configurable: true,
    value: jest.fn()
  });
});

afterEach(() => {
  document.body.replaceChildren();

  if (clipboardOriginal) {
    Object.defineProperty(navigator, "clipboard", clipboardOriginal);
  } else {
    delete navigator.clipboard;
  }

  if (execCommandOriginal) {
    Object.defineProperty(document, "execCommand", execCommandOriginal);
  } else {
    delete document.execCommand;
  }
});

test("usa la API del portapapeles cuando está disponible", async () => {
  const texto = "0001234567890\t3\n7791234567890\t2";
  const writeText = jest.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText }
  });

  await copiarTexto(texto);

  expect(writeText).toHaveBeenCalledWith(texto);
  expect(document.execCommand).not.toHaveBeenCalled();
  expect(document.querySelector("textarea")).not.toBeInTheDocument();
});

test("sin la API copia todo el texto seleccionado y restaura el foco", async () => {
  const texto = "0001234567890\t3\n7791234567890\t2";
  const boton = document.createElement("button");
  document.body.appendChild(boton);
  boton.focus();

  document.execCommand.mockImplementation(() => {
    const campo = document.activeElement;
    expect(campo.tagName).toBe("TEXTAREA");
    expect(campo.value.slice(campo.selectionStart, campo.selectionEnd)).toBe(texto);
    return true;
  });

  await expect(copiarTexto(texto)).resolves.toBeUndefined();

  expect(document.execCommand).toHaveBeenCalledWith("copy");
  expect(document.querySelector("textarea")).not.toBeInTheDocument();
  expect(boton).toHaveFocus();
});

test("informa un fallo de copia y limpia el campo temporal restaurando el foco", async () => {
  const boton = document.createElement("button");
  document.body.appendChild(boton);
  boton.focus();
  document.execCommand.mockReturnValue(false);

  await expect(copiarTexto("0001234567890\t3")).rejects.toThrow(
    "No se pudo copiar al portapapeles"
  );

  expect(document.execCommand).toHaveBeenCalledWith("copy");
  expect(document.querySelector("textarea")).not.toBeInTheDocument();
  expect(boton).toHaveFocus();
});
