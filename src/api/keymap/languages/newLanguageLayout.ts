/* bazecor-keymap -- Bazecor keymap library
 * Copyright (C) 2019  Keyboardio, Inc.
 * Copyright (C) 2019  DygmaLab SE
 *
 * This program is free software: you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 3.
 *
 * This program is distributed in the hope that it will be useful, but WITHOUT
 * ANY WARRANTY; without even the implied warranty of MERCHANTABILITY or FITNESS
 * FOR A PARTICULAR PURPOSE. See the GNU General Public License for more
 * details.
 *
 * You should have received a copy of the GNU General Public License along with
 * this program. If not, see <http://www.gnu.org/licenses/>.
 */

import { BaseKeycodeTableType, KeymapCodeTableType } from "../types";

function newLanguageLayout(
  baseKeyCodeTable: BaseKeycodeTableType[],
  language: string,
  newKeyCodeTable: KeymapCodeTableType[],
): BaseKeycodeTableType[] {
  if (language === "en-US") {
    return baseKeyCodeTable;
  }

  const newKeyByCode = new Map<number, KeymapCodeTableType>();
  const keysByNewGroup = new Map<string, KeymapCodeTableType[]>();

  for (const item of newKeyCodeTable) {
    if (!newKeyByCode.has(item.code)) {
      newKeyByCode.set(item.code, item);
    }
    if (item.newGroupName !== undefined) {
      const groupKeys = keysByNewGroup.get(item.newGroupName);
      if (groupKeys) {
        groupKeys.push(item);
      } else {
        keysByNewGroup.set(item.newGroupName, [item]);
      }
    }
  }

  return baseKeyCodeTable.map(group => {
    const newArray: KeymapCodeTableType[] = [];
    for (const key of group.keys) {
      const newKey = newKeyByCode.get(key.code);
      const isDeleteNewKey = Boolean(newKey && newKey.newGroupName && newKey.newGroupName !== group.groupName);
      if (!isDeleteNewKey) {
        newArray.push(newKey ?? key);
      }
    }

    const arrayFromAnotherGroup = keysByNewGroup.get(group.groupName) ?? [];

    return {
      ...group,
      keys: [...newArray, ...arrayFromAnotherGroup],
    };
  });
}

export default newLanguageLayout;
