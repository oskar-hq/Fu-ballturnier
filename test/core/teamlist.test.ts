import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseTeamList } from '../../src/core/teamlist.ts';

test('Teamliste: „1. FC …“ bleibt erhalten, echte Nummerierung und Spiegelstriche fallen weg', () => {
  assert.deepEqual(parseTeamList('Lehrer\n1. FC Wuselig\n  \nTeam Omar'), ['Lehrer', '1. FC Wuselig', 'Team Omar']);
  assert.deepEqual(parseTeamList('1. Lorax\n2. 1. FC Pfeifen\n3) Lehrerinnen'), ['Lorax', '1. FC Pfeifen', 'Lehrerinnen']);
  assert.deepEqual(parseTeamList('- Pink Pony Club\n• Lorax\n* FC Voll daneben'), ['Pink Pony Club', 'Lorax', 'FC Voll daneben']);
  assert.deepEqual(parseTeamList('1. FC Pfeifen'), ['1. FC Pfeifen']);
});
