/*
 * Retail oracle probe: C that is linked into the redalert2-recomp Linux host.
 * inject.py makes the lifted game call oracle_seed() before it takes its random
 * seed, and oracle_frame() at the end of every game frame (gamemd.exe 0x55DEA9).
 *
 * ORACLE_SCENE names a scene file, ORACLE_OUT the JSON-lines result.
 * Scene lines ('#' starts a comment; frames count from the first frame):
 *
 *   seed N                              nonzero decimal random seed
 *   at F create NAME TYPE HOUSE CX CY [DX DY]   HOUSE is an index into HouseClass::Array;
 *                                       placement is forced so three units can share a cell.
 *                                       DX DY are leptons from the middle of the cell (three men of
 *                                       one cell stand at 64 -64, -64 64 and 64 64)
 *   at F attack NAME NAME
 *   at F move NAME CX CY
 *   at F health NAME N
 *   at F mission NAME N                 queue mission N (5 Guard, 15 Hunt)
 *   at F byte NAME OFFSET VALUE         write one byte of the object, for a state that no order gives
 *   dump FROM TO STEP                   which frames are written
 *   picture FROM TO X Y W H             one rectangle per scene, raw RGB24 in ORACLE_OUT.rgb
 *                                       every frame from FROM through TO inclusive, top row first
 *   field NAME OFFSET SIZE [CLASS]      one more field of every object, SIZE 1, 2, 4 or 8 (double).
 *                                       CLASS limits it to one WhatAmI number: 1 unit, 2 aircraft,
 *                                       6 building, 15 infantry. An offset above 0x6C0 needs it: in
 *                                       another class it is another field, or a pointer of this run
 *   global NAME ADDRESS OFFSET SIZE     *(ADDRESS) + OFFSET, one value of each frame
 *   cell NAME CX CY OFFSET SIZE        one field of a map cell, one value of each frame
 *   house INDEX                         write this house on each dump: the base nodes [type, x, y, built, attempts]
 *                                       (0x5700), and the fields below
 *   housefield NAME OFFSET SIZE         one more field of every house that `house` names
 *   buildings                           write the id and index of each BuildingType once, for the node types
 *   ini SECTION KEY VALUE, limit SECONDS    for scene.sh: the lobby in RA2MD.INI, the time limit of the run
 *   only                                write the objects that the scene created, not the whole map
 *   end F                               stop the process after frame F
 */
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "win32hle.h"
#include "recomp_types.h"

#define M32(a) (*(uint32_t *)(uintptr_t)(uint32_t)(a))
#define M8(a) (*(uint8_t *)(uintptr_t)(uint32_t)(a))

enum { FRAME = 0xA8ED84, FIXED_SEED = 0xA8ED98, SCENARIO_INIT = 0xA8E7AC, MAP = 0x87F7E8,
       TECHNO_ITEMS = 0xA8EC78 + 4, TECHNO_COUNT = 0xA8EC78 + 16,
       TYPE_ITEMS = 0xA8EB00 + 4, TYPE_COUNT = 0xA8EB00 + 16,
       BUILDING_TYPE_ITEMS = 0xA83C68 + 4, BUILDING_TYPE_COUNT = 0xA83C68 + 16,
       HOUSE_NODES = 0x5708, HOUSE_NODE_COUNT = 0x5714,
       HOUSE_ITEMS = 0xA80228 + 4, HOUSE_COUNT = 0xA80228 + 16,
       CELL_ITEMS = 0x87F924, FLOOR_HEIGHT = 0x578080,
       VT_WHAT_AM_I = 0x2C, VT_TYPE = 0x88, VT_UNLIMBO = 0xD8, VT_QUEUE_MISSION = 0x1E8, VT_SET_TARGET = 0x3C8,
       VT_SET_DESTINATION = 0x480, VT_CREATE = 0x8C,
       MISSION_ATTACK = 1, MISSION_MOVE = 2 };

typedef struct { int frame; char verb[12], a[32], b[32]; int n[5]; int done; } action_t;
typedef struct { char name[24]; uint32_t base, offset; int size, class_id; } field_t;
static action_t g_action[256];
static field_t g_field[64], g_global[16], g_house_field[32];
static struct { field_t field; int x, y; } g_cell[64];
static int g_cells;
static int g_house[8], g_houses, g_house_fields, g_buildings;
static struct { char name[32]; uint32_t object, id; } g_named[128];
static int g_actions, g_fields, g_names, g_from, g_to = -1, g_step = 1, g_end = -1, g_first = -1, g_seeded, g_globals, g_only;
static uint32_t g_seed;
static FILE *g_out;
static struct { int from, to, x, y, w, h; FILE *file; } picture = { .to = -1 };

static void die(const char *what, const char *arg) {
    fprintf(stderr, "[oracle] ERROR %s: %s\n", what, arg);
    fflush(NULL);
    _Exit(3);
}

static void load(void) {
    static int loaded;
    if (loaded) return;
    loaded = 1;
    const char *path = getenv("ORACLE_SCENE"), *out = getenv("ORACLE_OUT");
    if (!path) return;
    FILE *f = fopen(path, "r");
    if (!f) die("cannot read the scene", path);
    if (!out || !(g_out = fopen(out, "w"))) die("cannot write ORACLE_OUT", out ? out : "(unset)");
    char line[256];
    while (fgets(line, sizeof line, f)) {
        char *hash = strchr(line, '#');
        if (hash) *hash = 0;
        char word[16];
        if (sscanf(line, "%15s", word) != 1) continue;
        action_t a;
        memset(&a, 0, sizeof a);
        int ok = 0, n = 0;
        if (!strcmp(word, "seed")) ok = g_seeded = sscanf(line, "%*s %u %n", &g_seed, &n) == 1 && g_seed;
        else if (!strcmp(word, "dump"))
            ok = sscanf(line, "%*s %d %d %d %n", &g_from, &g_to, &g_step, &n) == 3 && g_step > 0;
        else if (!strcmp(word, "picture") && picture.to < 0)
            ok = sscanf(line, "%*s %d %d %d %d %d %d %n", &picture.from, &picture.to,
                        &picture.x, &picture.y, &picture.w, &picture.h, &n) == 6 &&
                 picture.from >= 0 && picture.to >= picture.from && picture.w > 0 && picture.h > 0;
        else if (!strcmp(word, "end")) ok = sscanf(line, "%*s %d %n", &g_end, &n) == 1;
        else if (!strcmp(word, "field") || !strcmp(word, "global")) {
            field_t x = {0};
            if (*word == 'f') {
                ok = g_fields < 64 && sscanf(line, "%*s %23s %i %d %n%d %n", x.name, (int *)&x.offset, &x.size, &n, &x.class_id, &n) >= 3;
                if (x.offset >= 0x6C0 && !x.class_id) die("this field needs a CLASS", x.name);
                if (ok) g_field[g_fields++] = x;
            } else {
                ok = g_globals < 16 && sscanf(line, "%*s %23s %i %i %d %n", x.name, (int *)&x.base, (int *)&x.offset, &x.size, &n) == 4;
                if (ok) g_global[g_globals++] = x;
            }
            ok = ok && (x.size == 1 || x.size == 2 || x.size == 4 || x.size == 8);
        } else if (!strcmp(word, "cell")) {
            field_t x = {0};
            int cx, cy;
            ok = g_cells < 64 && sscanf(line, "%*s %23s %d %d %i %d %n", x.name, &cx, &cy, (int *)&x.offset, &x.size, &n) == 5 &&
                 (x.size == 1 || x.size == 2 || x.size == 4 || x.size == 8);
            if (ok) g_cell[g_cells].field = x, g_cell[g_cells].x = cx, g_cell[g_cells++].y = cy;
        } else if (!strcmp(word, "housefield")) {
            field_t x = {0};
            ok = g_house_fields < 32 && sscanf(line, "%*s %23s %i %d %n", x.name, (int *)&x.offset, &x.size, &n) == 3 &&
                 (x.size == 1 || x.size == 2 || x.size == 4 || x.size == 8);
            if (ok) g_house_field[g_house_fields++] = x;
        } else if (!strcmp(word, "house")) {
            ok = g_houses < 8 && sscanf(line, "%*s %d %n", &g_house[g_houses], &n) == 1 && g_house[g_houses] >= 0;
            g_houses += ok;
        } else if (!strcmp(word, "ini") || !strcmp(word, "limit")) {
            continue;                  /* scene.sh reads these */
        } else if (!strcmp(word, "buildings")) {
            sscanf(line, "%*s %n", &n);
            ok = g_buildings = 1;
        } else if (!strcmp(word, "only")) {
            sscanf(line, "%*s %n", &n);
            ok = g_only = 1;
        } else if (!strcmp(word, "at") && g_actions < 256 && sscanf(line, "%*s %d %11s %31s %n", &a.frame, a.verb, a.a, &n) == 3) {
            int used = 0;
            if (!strcmp(a.verb, "create")) {
                int count = sscanf(line + n, "%31s %d %d %d %n%d %d %n", a.b, a.n, a.n+1, a.n+2, &used, a.n+3, a.n+4, &used);
                ok = count == 4 || count == 6;
            } else if (!strcmp(a.verb, "attack")) ok = sscanf(line + n, "%31s %n", a.b, &used) == 1;
            else if (!strcmp(a.verb, "move")) ok = sscanf(line + n, "%d %d %n", a.n, a.n+1, &used) == 2;
            else if (!strcmp(a.verb, "health") || !strcmp(a.verb, "mission")) ok = sscanf(line + n, "%d %n", a.n, &used) == 1;
            else if (!strcmp(a.verb, "byte")) ok = sscanf(line + n, "%i %i %n", a.n, a.n+1, &used) == 2 && a.n[0] > 0 && a.n[0] < 0x6C0;
            n += used;
            if (ok) g_action[g_actions++] = a;
        }
        if (!ok || line[n]) die("bad scene line", line);
    }
    fclose(f);
    if (g_end < 0) die("missing or invalid end", path);
    if (g_to > g_end) die("dump after end", path);
    if (picture.to > g_end) die("picture after end", path);
    if (picture.to >= 0) {
        char rgb[strlen(out) + sizeof ".rgb"];
        sprintf(rgb, "%s.rgb", out);
        picture.file = fopen(rgb, "wb");
        if (!picture.file) die("cannot write picture", rgb);
    }
    for (int i = 0; i < g_actions; i++)
        if (g_action[i].frame > g_end) die("action after end", g_action[i].verb);
}

/* A thiscall into the lifted game: ecx, then stack arguments. The callee pops them. */
static uint32_t call(uint32_t va, uint32_t ecx, int n, const uint32_t *args) {
    uint32_t saved = g_ecx;
    g_ecx = ecx;
    uint32_t r = hle_call_guest(va, n, args);
    g_ecx = saved;
    return r;
}
static uint32_t method(uint32_t object, uint32_t slot, int n, const uint32_t *args) {
    return call(M32(M32(object) + slot), object, n, args);
}

static uint32_t cell_at(int cx, int cy, const char *name) {
    uint32_t cell = 0;
    if ((unsigned)cx < 512 && (unsigned)cy < 512)
        cell = M32(M32(CELL_ITEMS) + 4 * (cx + 512 * cy));
    if (!cell) die("no such cell for", name);
    return cell;
}

static int named(const char *name) {
    for (int i = 0; i < g_names; i++) if (!strcmp(g_named[i].name, name)) return i;
    die("no object with this name", name);
    return 0;
}
/* The object while it still exists; 0 once the game deleted it. */
static uint32_t live(const char *name) {
    int k = named(name);
    for (uint32_t i = 0; i < M32(TECHNO_COUNT); i++) {
        uint32_t o = M32(M32(TECHNO_ITEMS) + 4 * i);
        if (o == g_named[k].object && M32(o + 0x10) == g_named[k].id) return o;
    }
    return 0;
}

static void create(const action_t *a) {
    if (g_names == 128) die("too many objects", a->a);
    for (int i = 0; i < g_names; i++)
        if (!strcmp(g_named[i].name, a->a)) die("name already in use", a->a);
    cell_at(a->n[1], a->n[2], a->a);
    uint32_t type = 0;
    for (uint32_t i = 0; i < M32(TYPE_COUNT) && !type; i++) {
        uint32_t t = M32(M32(TYPE_ITEMS) + 4 * i);
        if (!strncmp((char *)(uintptr_t)(t + 0x24), a->b, 24)) type = t;
    }
    if (!type) die("no such type", a->b);
    if ((uint32_t)a->n[0] >= M32(HOUSE_COUNT)) die("no such house for", a->a);
    uint32_t object = method(type, VT_CREATE, 1, (uint32_t[]){M32(M32(HOUSE_ITEMS) + 4 * a->n[0])});
    if (!object) die("the game created nothing", a->b);
    g_esp -= 16;                       /* the coordinates live on the guest stack */
    uint32_t at = g_esp;
    M32(at) = a->n[1] * 256 + 128 + a->n[3], M32(at + 4) = a->n[2] * 256 + 128 + a->n[4], M32(at + 8) = 0;
    M32(at + 8) = call(FLOOR_HEIGHT, MAP, 1, &at);
    M32(SCENARIO_INIT)++;
    uint32_t ok = method(object, VT_UNLIMBO, 2, (uint32_t[]){at, 0}) & 0xFF;
    M32(SCENARIO_INIT)--;
    g_esp += 16;
    if (!ok) die("the game refused the place of", a->a);
    snprintf(g_named[g_names].name, sizeof g_named[0].name, "%s", a->a);
    g_named[g_names].object = object;
    g_named[g_names++].id = M32(object + 0x10);
}

/* 0x5B35E0 copies the second argument into AL even on success. */
static void queue(uint32_t o, uint32_t mission, const char *name) {
    method(o, VT_QUEUE_MISSION, 2, (uint32_t[]){mission, 0});
    if (M32(o + 0xB4) != mission && !(M32(o + 0xAC) == mission && M32(o + 0xB4) == UINT32_MAX))
        die("the game refused the mission", name);
}

static void act(const action_t *a) {
    if (!strcmp(a->verb, "create")) { create(a); return; }
    uint32_t o = live(a->a);
    if (!o) die("the object is gone", a->a);
    if (!strcmp(a->verb, "attack")) {
        uint32_t target = live(a->b);
        if (!target) die("the target is gone", a->b);
        method(o, VT_SET_TARGET, 1, &target);
        if (M32(o + 0x2B4) != target) die("the game refused the target", a->b);
        queue(o, MISSION_ATTACK, a->a);
    } else if (!strcmp(a->verb, "move")) {
        method(o, VT_SET_DESTINATION, 2, (uint32_t[]){cell_at(a->n[0], a->n[1], a->a), 1});
        queue(o, MISSION_MOVE, a->a);
    } else if (!strcmp(a->verb, "mission")) {
        queue(o, a->n[0], a->a);
    } else if (!strcmp(a->verb, "byte")) {
        M8(o + a->n[0]) = a->n[1];
    } else {
        M32(o + 0x6C) = a->n[0];
    }
}

static void value(const field_t *f, uint32_t p) {
    if (f->size == 8) fprintf(g_out, "\"%s\":%.17g", f->name, *(double *)(uintptr_t)p);
    else fprintf(g_out, "\"%s\":%d", f->name, f->size == 1 ? M8(p) : f->size == 2 ? *(int16_t *)(uintptr_t)p : (int)M32(p));
}

static void capture(void) {
    const uint8_t *px = NULL;
    const uint32_t *pal;
    int w = 0, h = 0, pitch = 0, bpp = 0;
    if (!hle_dd_frame(&px, &w, &h, &pitch, &bpp, &pal, NULL) || !px || bpp != 16 ||
        picture.x < 0 || picture.y < 0 || picture.x > w - picture.w || picture.y > h - picture.h) {
        char screen[96];
        snprintf(screen, sizeof screen, "screen %dx%d, %d bpp", w, h, bpp);
        die("cannot capture picture", screen);
    }
    uint8_t row[3 * (size_t)picture.w];
    for (int y = 0; y < picture.h; y++) {
        const uint8_t *src = px + (picture.y + y) * pitch + 2 * picture.x;
        uint8_t *dst = row;
        for (int x = 0; x < picture.w; x++, src += 2) {
            unsigned pixel = src[0] | (src[1] << 8);
            unsigned r = pixel >> 11, g = (pixel >> 5) & 63, b = pixel & 31;
            *dst++ = (r << 3) | (r >> 2);
            *dst++ = (g << 2) | (g >> 4);
            *dst++ = (b << 3) | (b >> 2);
        }
        if (fwrite(row, 1, sizeof row, picture.file) != sizeof row) die("picture write failed", getenv("ORACLE_OUT"));
    }
}

static void dump(int frame) {
    /* The picture was drawn before this frame's logic and counter increment, so the draw read clock - 1. */
    fprintf(g_out, "{\"frame\":%d,\"clock\":%u,", frame, M32(FRAME));
    for (int k = 0; k < g_globals; k++) value(&g_global[k], M32(g_global[k].base) + g_global[k].offset), fputc(',', g_out);
    for (int k = 0; k < g_cells; k++)
        value(&g_cell[k].field, cell_at(g_cell[k].x, g_cell[k].y, g_cell[k].field.name) + g_cell[k].field.offset), fputc(',', g_out);
    if (g_buildings) {
        g_buildings = 0;
        fputs("\"buildings\":[", g_out);
        for (uint32_t i = 0; i < M32(BUILDING_TYPE_COUNT); i++)
            fprintf(g_out, "%s\"%.24s\"", i ? "," : "", (char *)(uintptr_t)(M32(M32(BUILDING_TYPE_ITEMS) + 4 * i) + 0x24));
        fputs("],", g_out);
    }
    if (g_houses) fputs("\"houses\":[", g_out);
    for (int i = 0; i < g_houses; i++) {
        if ((uint32_t)g_house[i] >= M32(HOUSE_COUNT)) die("no such house", "dump");
        uint32_t h = M32(M32(HOUSE_ITEMS) + 4 * g_house[i]);
        fprintf(g_out, "%s{\"house\":%d", i ? "," : "", g_house[i]);
        for (int k = 0; k < g_house_fields; k++) fputc(',', g_out), value(&g_house_field[k], h + g_house_field[k].offset);
        fputs(",\"nodes\":[", g_out);
        for (uint32_t k = 0; k < M32(h + HOUSE_NODE_COUNT); k++) {
            uint32_t n = M32(h + HOUSE_NODES) + 16 * k;
            fprintf(g_out, "%s[%d,%d,%d,%d,%d]", k ? "," : "", (int)M32(n), *(int16_t *)(uintptr_t)(n + 4), *(int16_t *)(uintptr_t)(n + 6), M8(n + 8), (int)M32(n + 12));
        }
        fputs("]}", g_out);
    }
    if (g_houses) fputs("],", g_out);
    fputs("\"objects\":[", g_out);
    int written = 0;
    for (uint32_t i = 0; i < M32(TECHNO_COUNT); i++) {
        uint32_t o = M32(M32(TECHNO_ITEMS) + 4 * i), owner = M32(o + 0x21C);
        const char *name = "";
        for (int k = 0; k < g_names; k++) if (g_named[k].object == o && g_named[k].id == M32(o + 0x10)) name = g_named[k].name;
        if (g_only && !*name) continue;
        fprintf(g_out, "%s{\"id\":%u,\"name\":\"%s\",\"type\":\"%.24s\",\"owner\":%d,\"x\":%d,\"y\":%d,\"z\":%d,\"health\":%d,\"mission\":%d,\"limbo\":%d",
                written++ ? "," : "", M32(o + 0x10), name, (char *)(uintptr_t)(method(o, VT_TYPE, 0, NULL) + 0x24),
                owner ? (int)M32(owner + 0x30) : -1, (int)M32(o + 0x9C), (int)M32(o + 0xA0), (int)M32(o + 0xA4),
                (int)M32(o + 0x6C), (int)M32(o + 0xAC), M8(o + 0x81));
        int class_id = g_fields ? (int)method(o, VT_WHAT_AM_I, 0, NULL) : 0;
        for (int k = 0; k < g_fields; k++)
            if (!g_field[k].class_id || g_field[k].class_id == class_id) fputc(',', g_out), value(&g_field[k], o + g_field[k].offset);
        fputc('}', g_out);
    }
    fputs("]}\n", g_out);
}

void oracle_seed(void) {
    load();
    if (g_seeded) M32(FIXED_SEED) = g_seed;
}

void oracle_frame(void) {
    load();
    if (!g_out) return;
    if (g_first < 0) g_first = M32(FRAME);
    int frame = M32(FRAME) - g_first;
    for (int i = 0; i < g_actions; i++)
        if (!g_action[i].done && g_action[i].frame <= frame) { g_action[i].done = 1; act(&g_action[i]); }
    if (frame >= g_from && frame <= g_to && (frame - g_from) % g_step == 0) dump(frame);
    if (frame >= picture.from && frame <= picture.to) capture();
    if (g_end >= 0 && frame >= g_end) {
        if (picture.file && fclose(picture.file)) die("picture close failed", getenv("ORACLE_OUT"));
        fclose(g_out);
        fprintf(stderr, "[oracle] done at frame %d\n", frame);
        fflush(NULL);
        _Exit(0);
    }
}
