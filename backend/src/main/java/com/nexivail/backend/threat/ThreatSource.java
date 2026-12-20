package com.nexivail.backend.threat;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.Table;

@Entity
@Table(name = "threat_sources")
class ThreatSource {
    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @Column(nullable = false, length = 64)
    private String slug;

    @Column(nullable = false, length = 128)
    private String name;

    protected ThreatSource() {
    }

    ThreatSource(String slug, String name) {
        this.slug = slug;
        this.name = name;
    }

    String name() {
        return name;
    }
}
