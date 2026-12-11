// selftest.ts — pruebas propias (sección 6 de TASK.md). Sale con exit != 0 si algo falla.
import { runScript } from './engine';
let okCount = 0;
let failCount = 0;
const failures: string[] = [];
function T(name: string, script: string, expected: string[]): void {
  const got = runScript(script);
  let good = got.length === expected.length;
  if (good) for (let i = 0; i < got.length; i++) if (got[i] !== expected[i]) { good = false; break; }
  if (good) okCount++;
  else {
    failCount++;
    failures.push(name + '\n  esperado: ' + JSON.stringify(expected) + '\n  obtenido: ' + JSON.stringify(got));
  }
}
export function selftest(): number {
  const t0 = Date.now();
  // literales e impresión
  T('entero', 'set A1 5\nget A1', ['5']);
  T('entero negativo', 'set A1 -42\nget A1', ['-42']);
  T('min int64', 'set A1 -9223372036854775808\nget A1', ['-9223372036854775808']);
  T('set entero fuera de rango', 'set A1 9223372036854775808\nget A1', ['#NUM!']);
  T('texto', 'set A1 "hola mundo"\nget A1', ['hola mundo']);
  T('texto vacio', 'set A1 ""\nget A1', ['']);
  T('bool', 'set A1 TRUE\nset B1 false\nget A1\nget B1', ['TRUE', 'FALSE']);
  T('clear', 'set A1 5\nclear A1\nget A1', ['']);
  T('vacio por defecto', 'get B7', ['']);
  // aritmética y conversiones
  T('vacio en aritmetica', 'set A1 =B1+1\nget A1\nget B1', ['1', '']);
  T('bool en aritmetica', 'set A1 =TRUE+TRUE\nset A2 =FALSE*7\nget A1\nget A2', ['2', '0']);
  T('texto en aritmetica', 'set A1 "x"\nset B1 =A1+1\nget B1', ['#VALUE!']);
  T('overflow suma', 'set A1 9223372036854775807\nset B1 =A1+1\nget B1', ['#NUM!']);
  T('overflow mul', 'set A1 =9223372036854775807*2\nget A1', ['#NUM!']);
  T('overflow resta min', 'set A1 -9223372036854775808\nset B1 =A1-1\nget B1', ['#NUM!']);
  T('abs min', 'set A1 -9223372036854775808\nset B1 =ABS(A1)\nget B1', ['#NUM!']);
  T('abs normal', 'set A1 =ABS(-5)\nget A1', ['5']);
  T('div cero', 'set A1 =1/0\nget A1', ['#DIV/0!']);
  T('mod cero', 'set A1 =5%0\nget A1', ['#DIV/0!']);
  T('div truncada', 'set A1 =-7/2\nset A2 =7/-2\nget A1\nget A2', ['-3', '-3']);
  T('mod signo dividendo', 'set A1 =-7%3\nset A2 =7%-3\nget A1\nget A2', ['-1', '1']);
  T('div min/-1', 'set A1 -9223372036854775808\nset B1 =A1/-1\nget B1', ['#NUM!']);
  T('mod min%-1', 'set A1 -9223372036854775808\nset B1 =A1%-1\nget B1', ['0']);
  T('literal grande en formula', 'set A1 =9223372036854775808\nget A1', ['#NUM!']);
  T('literal min en formula', 'set A1 =-9223372036854775808\nget A1', ['-9223372036854775808']);
  T('doble menos literal', 'set A1 =--5\nget A1', ['5']);
  T('unary sobre expr', 'set A1 =-(2+3)*2\nget A1', ['-10']);
  T('parentesis y precedencia', 'set A1 = 1 + 2 * 3\nget A1', ['7']);
  // concatenación
  T('concat', 'set A1 ="a"&"b"&1&TRUE\nget A1', ['ab1TRUE']);
  T('concat vacio', 'set A1 =B1&"x"\nget A1', ['x']);
  // comparaciones
  T('cmp numericas', 'set A1 =1<2\nset A2 =2<=2\nset A3 =3>4\nset A4 =1<>1\nget A1\nget A2\nget A3\nget A4', ['TRUE', 'TRUE', 'FALSE', 'FALSE']);
  T('cmp bool/vacio como enteros', 'set A1 =1=TRUE\nset A2 =B1=0\nget A1\nget A2', ['TRUE', 'TRUE']);
  T('cmp texto', 'set A1 ="a"<"b"\nset A2 ="b"="b"\nset A3 ="Z"<"a"\nget A1\nget A2\nget A3', ['TRUE', 'TRUE', 'TRUE']);
  T('cmp mixtas invalidas', 'set A1 ="a"<1\nset A2 =TRUE<"a"\nget A1\nget A2', ['#VALUE!', '#VALUE!']);
  T('cmp no asociativa', 'set A1 =1=2=3\nget A1', ['#SYNTAX!']);
  // errores: propagación izquierda a derecha, sintaxis, funciones
  T('propaga izquierda', 'set A1 =1/0\nset B1 ="x"+1\nset C1 =A1+B1\nset D1 =B1+A1\nget C1\nget D1', ['#DIV/0!', '#VALUE!']);
  T('sintaxis', 'set A1 =1+\nset A2 =(1\nset A3 =FOO\nget A1\nget A2\nget A3', ['#SYNTAX!', '#SYNTAX!', '#SYNTAX!']);
  T('nombre desconocido', 'set A1 =FOO(1)\nget A1', ['#NAME?']);
  T('args incorrectos', 'set A1 =SUM()\nset A2 =ABS(1,2)\nset A3 =IF(TRUE)\nset A4 =IF(1,2,3,4)\nget A1\nget A2\nget A3\nget A4', ['#ARGS!', '#ARGS!', '#ARGS!', '#ARGS!']);
  T('ref fuera de rango', 'set A1 =ZZZ1+1\nset A2 =A0\nget A1\nget A2', ['#REF!', '#REF!']);
  // IF perezoso
  T('if perezoso', 'set A1 =IF(TRUE,1,1/0)\nset A2 =IF(FALSE,1/0,2)\nget A1\nget A2', ['1', '2']);
  T('if dos args', 'set A1 =IF(0,5)\nset A2 =IF(2,5)\nget A1\nget A2', ['', '5']);
  T('if cond texto', 'set A1 =IF("x",1,2)\nget A1', ['#VALUE!']);
  T('if cond vacio', 'set A1 =IF(B1,10,20)\nget A1', ['20']);
  T('if rama con rango no evaluada', 'set A1 =IF(TRUE,1,A2:A9)\nget A1', ['1']);
  // ciclos
  T('ciclo de dos', 'set A1 =B1\nset B1 =A1\nget A1\nget B1\nset C1 =A1+1\nget C1', ['#CYCLE!', '#CYCLE!', '#CYCLE!']);
  T('autorref', 'set D1 =D1+1\nget D1', ['#CYCLE!']);
  T('romper ciclo', 'set A1 =B1\nset B1 =A1\nset A1 7\nget B1\nget A1', ['7', '7']);
  T('ciclo via rango', 'set A1 =SUM(A1:A3)\nget A1', ['#CYCLE!']);
  // copy y referencias relativas
  T('copy ejemplo enunciado', 'set A1 =A1+$A$1+A$1+$A1\ncopy A1 B2\ndeps B2\nget B2', ['A1 A2 B1 B2', '#CYCLE!']);
  T('copy relativa valores', 'set A1 =B1+1\nset B1 10\nget A1\ncopy A1 A2\nset B2 100\nget A2\ndeps A2', ['11', '101', 'B2']);
  T('copy literal', 'set A1 42\ncopy A1 A5\nget A5', ['42']);
  T('copy vacio', 'copy A1 B1\nget B1', ['']);
  T('copy rango', 'set A1 =SUM(B2:C3)\ncopy A1 B3\ndeps B3', ['C4 C5 D4 D5']);
  T('copy fuera tablero fila', 'set A1 =A2\ncopy A1 A100000\nget A100000', ['#REF!']);
  T('copy fuera tablero col', 'set ZZ1 =A1\ncopy ZZ1 A1\nget A1', ['#REF!']);
  T('copy rango fuera tablero', 'set A1 =SUM(A2:B2)\ncopy A1 A100000\nget A100000', ['#REF!']);
  // rangos en funciones
  T('sum/min/max/count ignoran no-enteros', 'set A1 1\nset A2 "x"\nset A3 TRUE\nset A4 4\nset B1 =SUM(A1:A4)\nset B2 =MIN(A1:A4)\nset B3 =MAX(A1:A4)\nset B4 =COUNT(A1:A4)\nget B1\nget B2\nget B3\nget B4', ['5', '1', '4', '2']);
  T('sum propaga error de rango', 'set A1 1\nset A2 =1/0\nset B1 =SUM(A1:A4)\nget B1', ['#DIV/0!']);
  T('sum sin numericos', 'set A1 "x"\nset A2 TRUE\nset B1 =SUM(A1:A2)\nset B2 =MIN(A1:A2)\nset B3 =MAX(A1:A2)\nset B4 =COUNT(A1:A2)\nget B1\nget B2\nget B3\nget B4', ['0', '0', '0', '0']);
  T('rango fuera de funcion', 'set B6 =A1:A4\nget B6', ['#VALUE!']);
  T('escalares en sum', 'set A1 =SUM(1,2,TRUE,B1)\nset A2 =COUNT(1,TRUE,B1)\nget A1\nget A2', ['4', '3']);
  T('escalar texto en sum', 'set A1 =SUM(1,"x")\nget A1', ['#VALUE!']);
  T('rango normalizado', 'set A1 1\nset C1 9\nget C1:A1', ['1,,9']);
  T('sum overflow', 'set A1 9223372036854775807\nset B1 =SUM(A1,A1)\nget B1', ['#NUM!']);
  // deps
  T('deps con rango', 'set A1 =SUM(B1:C2)+B1\ndeps A1', ['B1 B2 C1 C2']);
  T('deps sin refs', 'set A1 =1+2\ndeps A1', ['-']);
  T('deps literal', 'set A1 5\ndeps A1', ['-']);
  T('deps vacia', 'deps A9', ['-']);
  T('deps ref invalida no cuenta', 'set A1 =ZZZ1+1\ndeps A1\nget A1', ['-', '#REF!']);
  // get de rango
  T('get rango fila por fila', 'set A1 1\nset B1 2\nset A2 3\nset B2 4\nget A1:B2', ['1,2,3,4']);
  T('get rango con vacios y errores', 'set A1 1\nset A3 =1/0\nget A1:A3', ['1,,#DIV/0!']);
  // eval
  T('eval', 'set A1 5\neval A1*2\neval =SUM(A1:A1)\neval 1+', ['10', '5', '#SYNTAX!']);
  // comandos invalidos → #ERROR <línea>
  T('errores de comando', 'foo\nset A1\nset ZZZ1 5\nset A0 5\nclear A1 B1\nget\nset A1 007', [
    '#ERROR 1 comando invalido', '#ERROR 2 comando invalido', '#ERROR 3 comando invalido',
    '#ERROR 4 comando invalido', '#ERROR 5 comando invalido', '#ERROR 6 comando invalido',
    '#ERROR 7 comando invalido',
  ]);
  T('comentarios y blancos', '# hola\n\n   \nset A1 1\nget A1', ['1']);
  T('case insensitive', 'set a1 5\nget A1\nset b1 =sum(a1:a1)\nget B1\nset c1 =true\nget c1', ['5', '5', 'TRUE']);
  T('ref con $ en comandos', 'set $A$1 8\nget A1', ['8']);
  // cadena de 20.000 celdas (profundidad del grafo) + 2.000 get: sin desbordar la pila y en tiempo razonable
  const parts: string[] = ['set A1 1'];
  for (let i = 2; i <= 20000; i++) parts.push('set A' + i + ' =A' + (i - 1) + '+1');
  parts.push('get A20000', 'deps A20000');
  for (let i = 1; i <= 2000; i++) parts.push('get A' + i);
  const t1 = Date.now();
  const r = runScript(parts.join('\n'));
  const chainMs = Date.now() - t1;
  const exp: string[] = ['20000', 'A19999'];
  for (let i = 1; i <= 2000; i++) exp.push(String(i));
  T('cadena 20000 + 2000 gets', parts.join('\n'), exp);
  if (chainMs > 2000) { failCount++; failures.push('cadena20000 tardo ' + chainMs + 'ms (> 2000ms)'); }
  const totalMs = Date.now() - t0;
  console.log('SELFTEST OK=' + okCount + ' FAIL=' + failCount + ' tiempo=' + totalMs + 'ms (cadena20000+2000gets=' + chainMs + 'ms)');
  for (const f of failures) console.log('FALLO ' + f);
  return failCount === 0 ? 0 : 1;
}
