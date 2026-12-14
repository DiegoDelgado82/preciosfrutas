import React, { useEffect, useMemo, useRef, useState } from "react";
import { collection, deleteDoc, doc, getDocs, onSnapshot, updateDoc } from "firebase/firestore";
import { db } from "../firebaseConfig";
import Swal from "sweetalert2";
import * as XLSX from "xlsx";
import { copiarTexto } from "../utils/clipboard";
import { obtenerFechasDeCreacion } from "../utils/ordenPrecios";

const aplicarCambiosPendientes = (precios, cambios) => precios.map((precio) => ({
  ...precio,
  ...Object.fromEntries(Object.entries(cambios.get(precio.id) || {})
    .map(([campo, cambio]) => [campo, cambio.valor]))
}));

const esCantidadValida = (valor) => valor !== "" && Number.isInteger(Number(valor)) && Number(valor) >= 1;

const DeleteIcon = () => (
  <svg aria-hidden="true" viewBox="0 0 16 16" focusable="false">
    <path d="M5.5 1A1.5 1.5 0 0 0 4 2.5V3H1.5v1.5h1l.7 9A1.5 1.5 0 0 0 4.7 15h6.6a1.5 1.5 0 0 0 1.5-1.5l.7-9h1V3H12v-.5A1.5 1.5 0 0 0 10.5 1h-5ZM5.5 2.5h5V3h-5v-.5ZM4 4.5h8l-.7 9H4.7l-.7-9ZM6 6v5.5h1.5V6H6Zm2.5 0v5.5H10V6H8.5Z" />
  </svg>
);

const DownloadIcon = () => (
  <svg aria-hidden="true" viewBox="0 0 16 16" focusable="false">
    <path d="M7.25 1h1.5v7.2l2.4-2.4 1.05 1.05L8 11.05l-4.2-4.2L4.85 5.8l2.4 2.4V1Z" />
    <path d="M2 10.5h1.5v3h9v-3H14V15H2v-4.5Z" />
  </svg>
);

const ListaPrecios = () => {
  const [registros, setRegistros] = useState([]);
  const [fechasDeCreacion, setFechasDeCreacion] = useState({});
  const [errorOrden, setErrorOrden] = useState(false);
  const [borradoresCantidad, setBorradoresCantidad] = useState({});
  const [eliminandoTodos, setEliminandoTodos] = useState(false);
  const preciosConfirmados = useRef([]);
  const cambiosPendientes = useRef(new Map());
  const versionesConfirmadas = useRef(new Map());
  const siguienteVersion = useRef(0);

  const precios = useMemo(() => {
    const fecha = (precio) => precio.creadoEn?.toMillis?.() ?? fechasDeCreacion[precio.id] ?? 0;
    return [...registros].sort((a, b) => fecha(a) - fecha(b));
  }, [registros, fechasDeCreacion]);

  useEffect(() => {
    let activo = true;
    let consultandoFechas = false;
    const idsConsultados = new Set();

    const cargarFechasAnteriores = async () => {
      const sinFecha = preciosConfirmados.current.filter((precio) =>
        !precio.creadoEn && !idsConsultados.has(precio.id)
      );
      if (!activo || consultandoFechas || sinFecha.length === 0) return;

      consultandoFechas = true;
      sinFecha.forEach((precio) => idsConsultados.add(precio.id));
      try {
        const fechas = await obtenerFechasDeCreacion(db);
        Object.keys(fechas).forEach((id) => idsConsultados.add(id));
        if (activo) {
          setFechasDeCreacion((anteriores) => ({ ...anteriores, ...fechas }));
          setErrorOrden(false);
        }
      } catch (error) {
        console.error(error);
        if (activo) setErrorOrden(true);
      } finally {
        consultandoFechas = false;
        // Una pestaña anterior puede haber agregado registros mientras consultábamos.
        if (activo) cargarFechasAnteriores();
      }
    };

    const unsubscribe = onSnapshot(collection(db, "precios_faltantes"), (snapshot) => {
      const lista = snapshot.docs.map((docSnap) => ({
        id: docSnap.id,
        ...docSnap.data({ serverTimestamps: "estimate" })
      }));
      const anteriores = new Map(preciosConfirmados.current.map((precio) => [precio.id, precio]));
      preciosConfirmados.current = lista.map((precio) => {
        const anterior = anteriores.get(precio.id);
        const pendientes = cambiosPendientes.current.get(precio.id);
        if (!anterior || !pendientes) return precio;

        // Los eventos locales de Firestore todavía pueden contener cambios sin confirmar.
        const confirmado = { ...precio };
        Object.keys(pendientes).forEach((campo) => { confirmado[campo] = anterior[campo]; });
        return confirmado;
      });
      setRegistros(aplicarCambiosPendientes(preciosConfirmados.current, cambiosPendientes.current));

      cargarFechasAnteriores();
    });

    return () => {
      activo = false;
      unsubscribe();
    };
  }, []);

  const handleActualizar = async (id, campo, valor) => {
    const precio = preciosConfirmados.current.find((registro) => registro.id === id);
    if (!precio) return;
    const pendientes = cambiosPendientes.current.get(id) || {};
    const valorActual = pendientes[campo]?.valor ?? precio[campo];
    if (valorActual === valor) return;

    const version = ++siguienteVersion.current;
    cambiosPendientes.current.set(id, { ...pendientes, [campo]: { valor, version } });
    setRegistros(aplicarCambiosPendientes(preciosConfirmados.current, cambiosPendientes.current));

    const quitarPendiente = () => {
      const actuales = cambiosPendientes.current.get(id);
      if (actuales?.[campo]?.version !== version) return false;
      delete actuales[campo];
      if (Object.keys(actuales).length === 0) cambiosPendientes.current.delete(id);
      return true;
    };

    try {
      await updateDoc(doc(db, "precios_faltantes", id), { [campo]: valor });
      const clave = `${id}:${campo}`;
      if (version > (versionesConfirmadas.current.get(clave) || 0)) {
        versionesConfirmadas.current.set(clave, version);
        preciosConfirmados.current = preciosConfirmados.current.map((registro) =>
          registro.id === id ? { ...registro, [campo]: valor } : registro
        );
      }
      quitarPendiente();
    } catch (error) {
      console.error(error);
      if (quitarPendiente()) {
        if (campo === "cantidad") {
          setBorradoresCantidad((anteriores) => {
            if (Number(anteriores[id]) !== valor) return anteriores;
            const nuevos = { ...anteriores };
            delete nuevos[id];
            return nuevos;
          });
        }
        Swal.fire("Error", "No se pudo guardar el cambio. Intentá nuevamente.", "error");
      }
    } finally {
      setRegistros(aplicarCambiosPendientes(preciosConfirmados.current, cambiosPendientes.current));
    }
  };

  const handleCantidad = (id, valor) => {
    setBorradoresCantidad((anteriores) => ({ ...anteriores, [id]: valor }));
    if (esCantidadValida(valor)) handleActualizar(id, "cantidad", Number(valor));
  };

  const handleSalirCantidad = (id, valor) => {
    setBorradoresCantidad((anteriores) => {
      const nuevos = { ...anteriores };
      delete nuevos[id];
      return nuevos;
    });
    if (!esCantidadValida(valor)) {
      Swal.fire("Cantidad inválida", "Ingresá una cantidad entera mayor a 0.", "warning");
    }
  };

  const handleEliminar = async (id) => {
    try {
      await deleteDoc(doc(db, "precios_faltantes", id));
      Swal.fire({
        toast: true,
        position: "top-end",
        icon: "success",
        title: "Precio eliminado",
        showConfirmButton: false,
        timer: 1500,
        timerProgressBar: true
      });
    } catch (error) {
      console.error(error);
      Swal.fire("Error", "No se pudo eliminar el registro", "error");
    }
  };

  const handleDescargarExcel = () => {
    const data = precios.map((p) => ({
      EAN: p.ean,
      CANTIDAD: p.cantidad,
      DESCRIPCION: p.descripcion,
      TIPO: p.tipo,
      NUMERO: p.nro
    }));

    const worksheet = XLSX.utils.json_to_sheet(data);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, "Precios");
    XLSX.writeFile(workbook, "precios_faltantes.xlsx");
  };

  const handleCopiar = async (tipo) => {
    const preciosDelTipo = precios.filter((precio) => precio.tipo === tipo);
    if (preciosDelTipo.length === 0) return;

    const texto = preciosDelTipo
      .map((precio) => `${precio.ean}\t${precio.cantidad}`)
      .join("\n");

    try {
      await copiarTexto(texto);
      Swal.fire({
        toast: true,
        position: "top-end",
        icon: "success",
        title: `${tipo} copiado`,
        showConfirmButton: false,
        timer: 1500,
        timerProgressBar: true
      });
    } catch (error) {
      console.error(error);
      Swal.fire("Error", "No se pudo copiar. Revisá el permiso del portapapeles e intentá nuevamente.", "error");
    }
  };

  const handleEliminarTodos = async () => {
    const primeraConfirmacion = await Swal.fire({
      title: "¿Eliminar todos los precios?",
      text: "Esta acción borrará todos los precios cargados.",
      icon: "warning",
      showCancelButton: true,
      confirmButtonText: "Continuar",
      cancelButtonText: "Cancelar",
      confirmButtonColor: "#dc3545"
    });

    if (!primeraConfirmacion.isConfirmed) return;

    const segundaConfirmacion = await Swal.fire({
      title: "Confirmación final",
      text: `Se eliminarán ${precios.length} registros y no se podrán recuperar.`,
      icon: "error",
      showCancelButton: true,
      confirmButtonText: "Sí, eliminar todos",
      cancelButtonText: "No, conservarlos",
      confirmButtonColor: "#dc3545",
      reverseButtons: true
    });

    if (!segundaConfirmacion.isConfirmed) return;

    setEliminandoTodos(true);

    try {
      const snapshot = await getDocs(collection(db, "precios_faltantes"));
      await Promise.all(
        snapshot.docs.map((docItem) =>
          deleteDoc(doc(db, "precios_faltantes", docItem.id))
        )
      );

      Swal.fire({
        title: "Eliminados",
        text: "Todos los precios fueron borrados.",
        icon: "success",
        timer: 1000,
        showConfirmButton: false
      });
    } catch (error) {
      console.error(error);
      Swal.fire("Error", "No se pudieron eliminar todos los precios", "error");
    } finally {
      setEliminandoTodos(false);
    }
  };

  return (
    <section className="price-list">
      <div className="price-list-heading">
        <h4>Precios cargados</h4>

        <div className="price-list-tools">
          {["Peroquet", "A4"].map((tipo) => (
            <button
              key={tipo}
              type="button"
              className="btn btn-sm btn-outline-primary"
              onClick={() => handleCopiar(tipo)}
              disabled={!precios.some((precio) => precio.tipo === tipo)}
              title={`Copiar EAN y cantidad de ${tipo} para Genesix`}
            >
              Copiar {tipo}
            </button>
          ))}
          <button
            type="button"
            className="btn btn-sm btn-success"
            onClick={handleDescargarExcel}
            disabled={precios.length === 0}
            title="Descargar Excel"
          >
            <DownloadIcon />
            <span>Excel</span>
          </button>
          <button
            type="button"
            className="btn btn-sm btn-danger"
            onClick={handleEliminarTodos}
            disabled={precios.length === 0 || eliminandoTodos}
            title="Eliminar todos"
          >
            <DeleteIcon />
            <span>{eliminandoTodos ? "Eliminando..." : "Eliminar todos"}</span>
          </button>
        </div>
      </div>

      {errorOrden && (
        <p className="text-warning small" role="status">
          No se pudo recuperar el orden de los registros anteriores. Recargá la página para reintentar.
        </p>
      )}

      {precios.length === 0 ? (
        <p className="text-muted">No hay precios cargados aun.</p>
      ) : (
        <div className="price-table-scroll table-responsive">
          <table className="prices-table table table-bordered align-middle">
            <colgroup>
              <col className="product-column" />
              <col className="quantity-column" />
              <col className="type-column" />
              <col className="actions-column" />
            </colgroup>
            <thead className="table-light">
              <tr>
                <th>PRODUCTO</th>
                <th>CANT</th>
                <th>TIPO</th>
                <th><span className="visually-hidden">Acciones</span></th>
              </tr>
            </thead>
            <tbody>
              {precios.map((p) => (
                <tr key={p.id}>
                  <td>
                    <strong>{p.ean}</strong>
                    <br />
                    <small>{p.descripcion}</small>
                  </td>
                  <td>
                    <input
                      type="number"
                      id={`cantidad-${p.id}`}
                      className="form-control"
                      aria-label={`Cantidad de ${p.descripcion}`}
                      value={borradoresCantidad[p.id] ?? p.cantidad}
                      onChange={(e) => handleCantidad(p.id, e.target.value)}
                      onBlur={(e) => handleSalirCantidad(p.id, e.target.value)}
                      min="1"
                      step="1"
                    />
                  </td>
                  <td>
                    <select
                      id={`tipo-${p.id}`}
                      className="form-select"
                      aria-label={`Tipo de ${p.descripcion}`}
                      value={p.tipo}
                      onChange={(e) => handleActualizar(p.id, "tipo", e.target.value)}
                    >
                      <option value="A4">A4</option>
                      <option value="Semáforo">Semáforo</option>
                      <option value="Imágen">Imágen</option>
                      <option value="Peroquet">Peroquet</option>
                    </select>
                  </td>
                  <td className="price-actions">
                    <button
                      type="button"
                      className="btn btn-sm btn-danger icon-button"
                      onClick={() => handleEliminar(p.id)}
                      title="Eliminar"
                      aria-label={`Eliminar ${p.descripcion}`}
                    >
                      <DeleteIcon />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
};

export default ListaPrecios;
