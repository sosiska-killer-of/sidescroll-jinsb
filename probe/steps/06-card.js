const card = views("CSActivityContentView")[0]; let p = card; for (let i = 0; i < 6; i++) p = p.superview(); tree(p, 0, 12);
