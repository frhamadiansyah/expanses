/* "Courses/lessons" becomes "Courses or lessons" (owner, 27 Nov 2026). The key stays `education.courses_lessons`, so
   budgets, bills and every transaction keep their category. As 0134: only a row that still carries its key and the very
   name the app gave it is renamed, on each phone's own copy; nothing is sent and no sync clock moves. A row that reaches
   a phone by sync later with the old name is renamed on open (renameSyncedFormerDefaultsTx). */
UPDATE accounts SET name = 'Courses or lessons' WHERE subtype = 'category' AND kind = 'expense' AND system_key = 'education.courses_lessons' AND name = 'Courses/lessons';
