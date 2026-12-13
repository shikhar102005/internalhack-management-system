/* global document */

/** @param {Document | DocumentFragment} root */
export function readVtopTimetablePage(root = document, { copiedTable = false } = {}) {
  let grid = root.querySelector('#timeTableStyle');
  const semesterSelect = /** @type {HTMLSelectElement | null} */ (root.querySelector('#semesterSubId'));
  const selectedSemester = semesterSelect?.selectedOptions[0];
  const semesterName = selectedSemester?.textContent?.trim();
  const chosen = semesterName && !/^(?:choose|select)\b/i.test(semesterName);
  const semester = chosen ? semesterName : root === document ? undefined : 'Imported semester';
  const semesterId = chosen ? selectedSemester.value?.trim() || undefined : undefined;
  function detachedText(node) {
    if (node.nodeType === 3) return node.textContent ?? '';
    if (node.nodeName === 'BR') return '\n';
    if (['SCRIPT', 'STYLE', 'TEMPLATE'].includes(node.nodeName)) return '';
    const content = [...node.childNodes].map(detachedText).join('');
    return ['DIV', 'P'].includes(node.nodeName) ? content + '\n' : content;
  }
  function text(cell) {
    if (!cell) return '';
    return (cell.isConnected && cell.innerText !== undefined ? cell.innerText : detachedText(cell)).trim();
  }
  if (!grid && copiedTable) {
    const matching = [...root.querySelectorAll('table')].filter(table =>
      table.rows.length >= 6 && text(table.rows[0]?.cells[0]) === 'THEORY' &&
      text(table.rows[0]?.cells[1]) === 'Start' && text(table.rows[2]?.cells[0]) === 'LAB' &&
      text(table.rows[2]?.cells[1]) === 'Start'
    );
    if (matching.length === 1) grid = matching[0];
  }
  if (!grid || !semester || grid.rows.length < 6 || grid.rows.length % 2) throw new Error('Unexpected VTOP timetable grid');
  const days = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'];
  const time = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
  const code = '[A-Z]{3,8}\\d{3,5}[A-Z]?';
  const course = new RegExp(`^(${code})\\s*-\\s*(.+)$`, 'i');
  const assignment = new RegExp(`^([A-Z0-9]+)-(${code})-([A-Z]+)-(.+)-([A-Z0-9]+)$`, 'i');
  const assignedCode = new RegExp(`\\b${code}\\b`, 'i');
  const catalog = root.querySelector('#studentDetailsList table');
  const courseIndex = catalog?.rows[0] ? [...catalog.rows[0].cells].findIndex((cell) => text(cell) === 'Course') : -1;
  const titles = new Map();
  if (courseIndex >= 0) {
    for (const row of [...catalog.rows].slice(1)) {
      const match = text(row.cells[courseIndex]).split('\n')[0].match(course);
      if (match) titles.set(match[1].toUpperCase(), match[2].trim());
    }
  }

  function readTimes(startRow, endRow, type) {
    const start = [...grid.rows[startRow].cells].map(text);
    const end = [...grid.rows[endRow].cells].map(text);
    if (start[0] !== type || start[1] !== 'Start' || end[0] !== 'End') throw new Error('Unexpected VTOP timetable time bands');
    return { starts: start.slice(2), ends: end.slice(1) };
  }

  const theory = readTimes(0, 1, 'THEORY');
  const lab = readTimes(2, 3, 'LAB');
  const slots = new Map();
  for (let index = 4; index < grid.rows.length; index += 2) {
    const theoryRow = grid.rows[index];
    const labRow = grid.rows[index + 1];
    const dayOfWeek = days.indexOf(text(theoryRow.cells[0]).toUpperCase()) + 1;
    if (!dayOfWeek || text(theoryRow.cells[1]) !== 'THEORY' || text(labRow.cells[0]) !== 'LAB') {
      throw new Error('Unexpected VTOP timetable day');
    }

    for (const [row, offset, band] of [[theoryRow, 2, theory], [labRow, 1, lab]]) {
      for (const [column, cell] of [...row.cells].slice(offset).entries()) {
        for (const label of text(cell).split('\n').map((value) => value.trim()).filter(Boolean)) {
          const match = label.match(assignment);
          if (!match) {
            if (assignedCode.test(label)) throw new Error('Unexpected VTOP timetable class');
            continue;
          }
          const startTime = band.starts[column];
          const endTime = band.ends[column];
          if (!time.test(startTime) || !time.test(endTime) || startTime >= endTime) throw new Error('Invalid assigned timetable time');
          const courseCode = match[2].toUpperCase();
          const slotCode = match[1];
          const roomCode = match[4].trim();
          const classType = match[3].toUpperCase();
          const key = JSON.stringify([dayOfWeek, startTime, endTime, courseCode, slotCode, roomCode, classType]);
          slots.set(key, { courseCode, courseTitle: titles.get(courseCode) ?? courseCode, slotCode, dayOfWeek, startTime, endTime, roomCode, classType });
        }
      }
    }
  }
  return { source: 'VTOP', version: 1, semester, ...(semesterId ? { semesterId } : {}), capturedAt: new Date().toISOString(), slots: [...slots.values()]
    .sort((a, b) => a.dayOfWeek - b.dayOfWeek || a.startTime.localeCompare(b.startTime)) };
}
