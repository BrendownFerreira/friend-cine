-- Fila: original e faixas antes das posições ativadas à mão (maior primeiro).
ALTER TABLE jobs ADD COLUMN priority INTEGER NOT NULL DEFAULT 0;
DROP INDEX jobs_state_resource;
CREATE INDEX jobs_next ON jobs(state, resource, priority DESC, id);

-- Miniaturas, prévia e pôster de reserva por fonte (caminhos relativos a DATA_DIR/media; nulos até serem gerados).
ALTER TABLE sources ADD COLUMN thumbs_vtt_path TEXT;
ALTER TABLE sources ADD COLUMN preview_path TEXT;
ALTER TABLE sources ADD COLUMN poster_path TEXT;

-- BANDWIDTH do master (pico medido nos segmentos, bit/s); `bitrate` fica com a média.
ALTER TABLE versions ADD COLUMN peak_bitrate INTEGER;
